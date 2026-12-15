"""Shared skill archive installation logic.

Pure business logic — no FastAPI/HTTP dependencies.
Both Gateway and Client delegate to these functions.
"""

import asyncio
import codecs
import concurrent.futures
import json
import logging
import os
import posixpath
import shutil
import stat
import unicodedata
import zipfile
import zlib
from asyncio import timeout
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath, PureWindowsPath

from deerflow.config import get_app_config
from deerflow.skills.package_files import MAX_MODEL_BYTES, MAX_MODEL_FILE_BYTES, MAX_MODEL_FILES, is_code_path, is_executable_binary_prefix
from deerflow.skills.permissions import make_skill_tree_sandbox_readable
from deerflow.skills.security_scanner import SkillReviewUnavailableError, build_review_model, scan_skill_content
from deerflow.skills.security_static_scanner import (
    StaticFinding,
    StaticScanBlockedError,
    StaticScannerError,
    enforce_static_scan,
    scan_archive_preflight,
    skill_scan_enabled,
)
from deerflow.skills.skillscan.orchestrator import INSTALL_WAIVABLE_RULES, NON_WAIVABLE_INSTALL_RULES, sensitive_package_content_finding
from deerflow.skills.types import SKILL_MD_FILE
from deerflow.utils.assembly_io import run_assembly
from deerflow.utils.host_paths import windows_incompatible_segment

logger = logging.getLogger(__name__)

# Mirror the path limits export.py applies to installed skills, so an archive
# that cannot be listed or extracted fails as a validation error instead of an
# OS error during installation. Export limits depth relative to the skill root,
# so the archive limit adds the enclosing skill directory component.
_MAX_MEMBER_PATH_BYTES = 1024
_MAX_MEMBER_DEPTH = 33
_MAX_MEMBER_SEGMENT_BYTES = 255

# Model moderation is one network round trip per reviewed file (~12s measured on
# a 102-file package), and a package can hold far more files than that. Serial
# review pushed large installs past the reverse proxy's read timeout, so reviews
# overlap under a fixed bound: it keeps provider rate limits, per-file model
# construction and memory in check while cutting wall-clock time by roughly this
# factor. Raising it is an operator call (a gateway may share a rate limit with
# every other scan), hence the environment override rather than a constant.
_DEFAULT_MODEL_REVIEW_CONCURRENCY = 6
_MAX_MODEL_REVIEW_CONCURRENCY = 16
# Bound retries and SDK calls so one stalled provider cannot hold an install open.
_MODEL_FILE_REVIEW_TIMEOUT_SECONDS = 30
_MODEL_ARCHIVE_REVIEW_TIMEOUT_SECONDS = 120


def _model_review_concurrency() -> int:
    """Resolve ``DEER_FLOW_SKILL_SCAN_CONCURRENCY``, clamped to a usable bound."""
    raw = os.environ.get("DEER_FLOW_SKILL_SCAN_CONCURRENCY", "").strip()
    try:
        value = int(raw)
    except ValueError:
        return _DEFAULT_MODEL_REVIEW_CONCURRENCY
    return max(1, min(value, _MAX_MODEL_REVIEW_CONCURRENCY))


def _host_path_length(path: Path, *, windows: bool | None = None) -> int:
    """Return a path's length in the units the host filesystem limits."""
    if windows is None:
        windows = os.name == "nt"
    if windows:
        # Win32 path limits count UTF-16 code units, not UTF-8 bytes.
        return len(str(path).encode("utf-16-le")) // 2
    return len(os.fsencode(path))


def _host_path_limit(root: Path, *, windows: bool | None = None) -> int:
    """Return the destination filesystem's maximum path length in host units."""
    if windows is None:
        windows = os.name == "nt"
    if windows:
        try:
            import winreg

            with winreg.OpenKey(
                winreg.HKEY_LOCAL_MACHINE,
                r"SYSTEM\CurrentControlSet\Control\FileSystem",
            ) as key:
                if winreg.QueryValueEx(key, "LongPathsEnabled")[0]:
                    return 32767
        except (ImportError, OSError):
            pass
        return 260
    if hasattr(os, "pathconf"):
        try:
            return os.pathconf(root, "PC_PATH_MAX")
        except (OSError, ValueError):
            pass
    return 4096


_PROMPT_INPUT_DIRS = {"references", "templates"}
_PROMPT_INPUT_SUFFIXES = frozenset({".json", ".markdown", ".md", ".rst", ".txt", ".yaml", ".yml"})


class SkillAlreadyExistsError(ValueError):
    """Raised when a skill with the same name is already installed."""


class SkillSecurityScanError(ValueError):
    """Raised when a skill archive fails security scanning."""

    findings: list[StaticFinding]
    skill_name: str | None

    def __init__(self, message: str, *, findings: list[StaticFinding] | None = None, skill_name: str | None = None) -> None:
        super().__init__(message)
        self.findings = [dict(finding) for finding in (findings or [])]
        self.skill_name = skill_name


@dataclass(slots=True)
class ScanWarning:
    """One review finding the caller confirms before installing.

    Covers every content-risk verdict — a model ``warn`` or ``block``, and a
    waivable SkillScan ``CRITICAL`` rule — so a package is never refused for a
    judgement the user could read and accept. Archive-shape errors (a path that
    traverses, an oversized archive) still refuse: there is nothing to consent
    to when the package cannot be extracted or installed safely.
    """

    location: str
    decision: str
    reason: str
    severity: str = "HIGH"
    rule_id: str | None = None

    def as_dict(self) -> dict[str, str | None]:
        return {
            "location": self.location,
            "decision": self.decision,
            "reason": self.reason,
            "severity": self.severity,
            "rule_id": self.rule_id,
        }


class SkillScanWarningsError(SkillSecurityScanError):
    """Raised when executable content was flagged and the caller has not confirmed.

    Distinct from a block on purpose: the route answers 409 with the flagged files
    so a client can show them and ask, while a block stays an absolute refusal.
    """

    warnings: list[ScanWarning]

    def __init__(self, message: str, *, skill_name: str | None = None, warnings: list[ScanWarning] | None = None) -> None:
        super().__init__(message, skill_name=skill_name)
        self.warnings = list(warnings or [])


@dataclass(slots=True)
class ScanOutcome:
    """What a package-wide review produced: deterministic findings and confirmed risks."""

    static_findings: list[StaticFinding] = field(default_factory=list)
    warnings: list[ScanWarning] = field(default_factory=list)


# Accepted review warnings live beside the installed skill so the card can keep
# saying "a human let this in" long after the install response is gone. The loader
# only treats directories with SKILL.md as skills, so a sidecar dotfile is inert.
SCAN_WARNINGS_FILE = ".scan-warnings.json"


def write_scan_warnings(skill_dir: Path, warnings: list[ScanWarning]) -> None:
    """Record accepted warnings in the installed skill (best effort, never fatal)."""
    path = skill_dir / SCAN_WARNINGS_FILE
    try:
        if not warnings:
            path.unlink(missing_ok=True)
            return
        path.write_text(json.dumps([warning.as_dict() for warning in warnings], ensure_ascii=False, indent=2), encoding="utf-8")
    except OSError:
        logger.warning("Could not record scan warnings beside %s", skill_dir, exc_info=True)


def read_scan_warnings(skill_dir: Path) -> list[dict[str, str]]:
    """Read the warnings a past install accepted; an unreadable file reads as none."""
    try:
        payload = json.loads((skill_dir / SCAN_WARNINGS_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    if not isinstance(payload, list):
        return []
    return [entry for entry in payload if isinstance(entry, dict) and entry.get("location")]


class _SensitiveAdditionalText(SkillSecurityScanError):
    """A text file's secret-like content keeps it away from the model reviewer.

    Subclasses ``SkillSecurityScanError`` so a direct caller (and its tests) still
    reads the file:line and rule id; the installer catches it first and turns it
    into a confirmable warning instead of failing the install.
    """

    def __init__(self, location: str, finding: StaticFinding) -> None:
        self.finding = finding
        at_line = f":{finding['line']}" if finding.get("line") else ""
        super().__init__(f"Security scan flagged {location}{at_line} ({finding['rule_id']}): sensitive configuration kept out of model review")


def _static_finding_warning(skill_name: str, finding: StaticFinding) -> ScanWarning:
    """Turn a waivable CRITICAL finding into a confirmable warning with its line."""
    location = f"{skill_name}/{finding['file']}" if finding.get("file") else skill_name
    if finding.get("line"):
        location = f"{location}:{finding['line']}"
    reason = f"{finding['message']} Remediation: {finding['remediation']}"
    return ScanWarning(
        location=location,
        decision="block",
        reason=reason,
        severity=str(finding["severity"]),
        rule_id=str(finding["rule_id"]),
    )


def is_unsafe_zip_member(info: zipfile.ZipInfo) -> bool:
    """Return True if the zip member path is absolute, attempts directory
    traversal, or contains a colon.

    A colon has no legitimate use in a relative archive member path — zip
    entries always use ``/`` separators, and a real Windows drive prefix
    (``C:\\...``) is already rejected above as absolute. But on Windows/NTFS,
    a colon anywhere else in a path (e.g. ``scripts/run.sh:hidden.txt``)
    addresses an Alternate Data Stream on the preceding path component
    instead of creating a new file: it silently attaches extra content to
    ``scripts/run.sh`` rather than creating a sibling file. That stream is
    invisible to ``Path.rglob()`` / ``os.walk()``-based listing, so it would
    let an archive smuggle content past directory-based security scanning
    while the content still lands on disk. Reject outright rather than
    trying to allow-list "safe" colon positions.
    """
    name = info.filename
    if not name:
        return False
    normalized = name.replace("\\", "/")
    if normalized.startswith("/"):
        return True
    path = PurePosixPath(normalized)
    if path.is_absolute():
        return True
    if PureWindowsPath(name).is_absolute():
        return True
    if ".." in path.parts:
        return True
    if ":" in name:
        return True
    return False


def is_symlink_member(info: zipfile.ZipInfo) -> bool:
    """Detect symlinks based on the external attributes stored in the ZipInfo."""
    mode = info.external_attr >> 16
    return stat.S_ISLNK(mode)


def should_ignore_archive_entry(path: Path) -> bool:
    """Return True for macOS metadata dirs and dotfiles."""
    return path.name.startswith(".") or path.name == "__MACOSX"


def resolve_skill_dir_from_archive(temp_path: Path) -> Path:
    """Locate the skill root directory from extracted archive contents.

    Filters out macOS metadata (__MACOSX) and dotfiles (.DS_Store).

    Returns:
        Path to the skill directory.

    Raises:
        ValueError: If the archive is empty after filtering.
    """
    items = [p for p in temp_path.iterdir() if not should_ignore_archive_entry(p)]
    if not items:
        raise ValueError("Skill archive is empty")
    if len(items) == 1 and items[0].is_dir():
        return items[0]
    if not (temp_path / SKILL_MD_FILE).is_file():
        # Archives built outside this project often pair the package directory
        # with a README, a LICENSE or a marketplace manifest at the root, so the
        # "single top-level directory" rule misses them. Follow the only
        # directory that owns a root SKILL.md instead; two candidates stay an
        # error because choosing one would silently install the wrong package.
        candidates = [item for item in items if item.is_dir() and (item / SKILL_MD_FILE).is_file()]
        if len(candidates) == 1:
            return candidates[0]
    return temp_path


def _load_archive_extract_errors() -> tuple[type[BaseException], ...]:
    errors: list[type[BaseException]] = [
        zipfile.BadZipFile,
        zipfile.LargeZipFile,
        zlib.error,
        EOFError,
        RuntimeError,
    ]
    # LZMA support is an optional extension on CPython builds. Import it
    # lazily so a build without _lzma can still load the skills module and
    # install archives that use the codecs that are available.
    try:
        import lzma
    except ImportError:
        pass
    else:
        errors.append(lzma.LZMAError)
    try:
        from compression.zstd import ZstdError
    except ImportError:
        pass
    else:
        errors.append(ZstdError)
    return tuple(errors)


_ARCHIVE_EXTRACT_ERRORS = _load_archive_extract_errors()


def _archive_member_call(op, *args):
    """Translate corrupt/encrypted/unsupported ZIP member errors into ValueError while keeping host OS errors intact."""
    try:
        return op(*args)
    except _ARCHIVE_EXTRACT_ERRORS as exc:
        raise ValueError("File is not a valid ZIP archive") from exc
    except OSError as exc:
        if exc.errno is not None:
            raise
        raise ValueError("File is not a valid ZIP archive") from exc


def safe_extract_skill_archive(
    zip_ref: zipfile.ZipFile,
    dest_path: Path,
    max_total_size: int = 512 * 1024 * 1024,
    max_entries: int = 4096,
) -> None:
    """Safely extract a skill archive with security protections.

    Protections:
    - Reject absolute paths and directory traversal (..).
    - Skip symlink entries instead of materialising them.
    - Enforce a hard limit on total uncompressed size (zip bomb defence).
    - Enforce a hard limit on member count (zip bomb defence by entry count —
      a huge number of tiny/empty members can be cheap to store yet still
      slow to extract, independent of total size).
    - Reject executable binaries (ELF/PE/Mach-O) by magic bytes.
    - Reject member path segments that cannot be created on every host (Windows
      reserved device names, trailing dots or spaces), so an unusable member
      name fails the install instead of leaving a partially installed skill.

    Raises:
        ValueError: If unsafe, damaged, encrypted, or unsupported archive members,
            executable binaries, entry count, or size limit exceeded.
    """
    dest_root = dest_path.resolve()
    host_path_limit = _host_path_limit(dest_root)
    total_written = 0

    infos = zip_ref.infolist()
    if len(infos) > max_entries:
        # Early-abort before any per-member work below — mirrors the same
        # early-abort in skillscan/orchestrator.py::scan_archive_preflight
        # (its comment: "a huge member count is a bounded DoS vector even
        # when the total size is small"). That scan is optional
        # (skill_scan.enabled); this check must hold unconditionally since
        # it lives in the extraction path every install goes through.
        raise ValueError(f"Skill archive contains too many entries ({len(infos)} > {max_entries}).")

    # Validate every member before writing anything, so an archive whose paths
    # cannot form a file tree fails without leaving a partial install.
    planned: list[tuple[zipfile.ZipInfo, tuple[str, ...]]] = []
    seen_files: set[tuple[str, ...]] = set()
    seen_dirs: set[tuple[str, ...]] = set()
    for info in infos:
        if is_unsafe_zip_member(info):
            raise ValueError(f"Archive contains unsafe member path: {info.filename!r}")

        if is_symlink_member(info):
            logger.warning("Skipping symlink entry in skill archive: %s", info.filename)
            continue

        normalized_name = posixpath.normpath(info.filename.replace("\\", "/"))
        parts = PurePosixPath(normalized_name).parts
        if not parts or normalized_name in ("", "."):
            raise ValueError(f"Archive member path is not extractable: {info.filename!r}")
        if len(parts) > _MAX_MEMBER_DEPTH:
            raise ValueError(f"Archive member path is too deep: {info.filename!r}")
        if len(normalized_name.encode("utf-8")) > _MAX_MEMBER_PATH_BYTES:
            raise ValueError(f"Archive member path is too long: {info.filename!r}")
        for segment in parts:
            if len(segment.encode("utf-8")) > _MAX_MEMBER_SEGMENT_BYTES:
                raise ValueError(f"Archive member path segment is too long: {info.filename!r}")
            reason = windows_incompatible_segment(segment)
            if reason is not None:
                # Extraction creates one host path component per segment; a
                # Windows device name cannot become one, and the same names are
                # already refused for support-file writes and skill names.
                raise ValueError(f"Archive member path is not portable to Windows: {info.filename!r} ({reason})")

        if _host_path_length(dest_root.joinpath(*parts)) >= host_path_limit:
            raise ValueError(f"Archive member path is too long for the destination filesystem: {info.filename!r}")

        # Compare NFC+casefolded keys so case-insensitive and normalization-
        # sensitive filesystems cannot turn a distinct path into a collision.
        key = tuple(unicodedata.normalize("NFC", part).casefold() for part in parts)
        if any(key[:index] in seen_files for index in range(1, len(key))):
            raise ValueError(f"Archive member path conflicts with a file member: {info.filename!r}")
        if info.is_dir():
            if key in seen_files:
                raise ValueError(f"Archive contains conflicting member paths: {info.filename!r}")
            seen_dirs.add(key)
        else:
            if key in seen_dirs or key in seen_files:
                raise ValueError(f"Archive contains conflicting member paths: {info.filename!r}")
            seen_files.add(key)
        for index in range(1, len(key)):
            seen_dirs.add(key[:index])
        planned.append((info, parts))

    for info, parts in planned:
        member_path = dest_root.joinpath(*parts)
        if not member_path.resolve().is_relative_to(dest_root):
            raise ValueError(f"Zip entry escapes destination: {info.filename!r}")
        member_path.parent.mkdir(parents=True, exist_ok=True)

        if info.is_dir():
            member_path.mkdir(parents=True, exist_ok=True)
            continue

        with _archive_member_call(zip_ref.open, info) as src, member_path.open("wb") as dst:
            first_chunk = True
            while chunk := _archive_member_call(src.read, 65536):
                if first_chunk and is_executable_binary_prefix(chunk):
                    raise ValueError(f"Archive contains executable binary member: {info.filename!r}")
                first_chunk = False
                total_written += len(chunk)
                if total_written > max_total_size:
                    raise ValueError("Skill archive is too large or appears highly compressed.")
                dst.write(chunk)
        if os.name == "posix":
            member_path.chmod(0o755 if (info.external_attr >> 16) & 0o111 else 0o644)


def _is_prompt_input(rel_path: Path) -> bool:
    return bool(rel_path.parts) and rel_path.parts[0] in _PROMPT_INPUT_DIRS and rel_path.suffix.lower() in _PROMPT_INPUT_SUFFIXES


def _has_shebang(path: Path) -> bool:
    try:
        with path.open("rb") as f:
            return f.read(2) == b"#!"
    except OSError:
        return False


async def _is_code_file(path: Path, rel_path: Path) -> bool:
    """Classify code files anywhere in the tree for the executable scan policy.

    Applies :func:`is_code_file` lazily: name checks are pure and stay on the
    event loop; only the shebang sniff for extensionless files reads the file
    and is offloaded.
    """
    if is_code_path(rel_path):
        return True
    return not rel_path.suffix and await asyncio.to_thread(_has_shebang, path)


def _move_staged_skill_into_reserved_target(staging_target: Path, target: Path) -> None:
    installed = False
    reserved = False
    try:
        target.mkdir(mode=0o700)
        reserved = True
        for child in staging_target.iterdir():
            shutil.move(str(child), target / child.name)
        make_skill_tree_sandbox_readable(target)
        installed = True
    except FileExistsError as e:
        raise SkillAlreadyExistsError(f"Skill '{target.name}' already exists") from e
    finally:
        if reserved and not installed and target.exists():
            shutil.rmtree(target)


def _findings_for_file(findings: list[StaticFinding], rel_path: str) -> list[StaticFinding]:
    return [finding for finding in findings if finding.get("file") in {rel_path, None}]


def _read_additional_text(path: Path, rel_path: str, location: str) -> tuple[str, int] | None:
    """Recognize complete UTF-8 text while retaining at most one model input."""
    decoder = codecs.getincrementaldecoder("utf-8")()
    parts = []
    size = 0
    try:
        with path.open("rb") as stream:
            while chunk := stream.read(64 * 1024):
                if b"\0" in chunk:
                    return None
                decoded = decoder.decode(chunk)
                size += len(chunk)
                if size <= MAX_MODEL_FILE_BYTES:
                    parts.append(decoded)
        decoder.decode(b"", final=True)
    except UnicodeDecodeError:
        return None
    # A binary asset can have a valid text prefix past the limit, so apply the text budget only after validating EOF.
    if size > MAX_MODEL_FILE_BYTES:
        raise SkillSecurityScanError(f"Security scan failed for {location}: additional text file exceeds the review size limit")
    content = "".join(parts)
    sensitive = sensitive_package_content_finding(rel_path, content)
    if sensitive is not None:
        # Keep the secret away from the reviewer, but do not refuse the install:
        # the caller records this as a confirmable warning and skips the file.
        raise _SensitiveAdditionalText(location, sensitive)
    return content, size


def _read_required_text(path: Path, location: str) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except UnicodeDecodeError as e:
        raise SkillSecurityScanError(f"Security scan failed for {location}: file must be valid UTF-8") from e


async def _scan_skill_file_or_raise(content: str, rel_path: str, skill_name: str, *, executable: bool, static_findings: list[StaticFinding], app_config=None, review_model=None, warnings: list[ScanWarning] | None = None) -> None:
    location = f"{skill_name}/{rel_path}"
    try:
        async with timeout(_MODEL_FILE_REVIEW_TIMEOUT_SECONDS):
            result = await scan_skill_content(
                content,
                executable=executable,
                location=location,
                app_config=app_config,
                static_findings=static_findings,
                review_model=review_model,
                require_available=True,
            )
    except TimeoutError as e:
        raise SkillReviewUnavailableError(f"Security review timed out for {location}.") from e
    except SkillReviewUnavailableError:
        raise
    except Exception as e:
        raise SkillSecurityScanError(f"Security scan failed for {location}: {e}") from e

    decision = getattr(result, "decision", None)
    reason = str(getattr(result, "reason", "") or "No reason provided.")
    if decision == "block":
        # A model block is a judgement, not an impossibility: surface it as the
        # highest-severity warning and let a human decide after reading it.
        warning = ScanWarning(location=location, decision="block", reason=reason, severity="CRITICAL")
        if warnings is None:
            raise SkillScanWarningsError(
                f"Security review flagged {location} (model decision: block): {reason}. Confirm the flagged files to install.",
                skill_name=skill_name,
                warnings=[warning],
            )
        warnings.append(warning)
        return
    if executable and decision != "allow":
        # A warn withholds approval; it does not accuse. Record it and let the
        # package-wide pass decide, so the caller sees every flagged file at once
        # instead of the one that happened to finish first.
        if warnings is None:
            raise SkillScanWarningsError(
                f"Security review flagged executable {location} (model decision: {decision}): {reason}. Confirm the flagged files to install.",
                skill_name=skill_name,
                warnings=[ScanWarning(location=location, decision=str(decision), reason=reason)],
            )
        warnings.append(ScanWarning(location=location, decision=str(decision), reason=reason))
        return
    if decision not in {"allow", "warn"}:
        raise SkillSecurityScanError(f"Security scan failed for {location}: invalid scanner decision {decision!r}")


def scan_archive_preflight_or_raise(archive_path: Path, *, app_config=None) -> None:
    if not skill_scan_enabled(app_config):
        return
    result = scan_archive_preflight(archive_path)
    if result["blocked"]:
        critical = [finding for finding in result["findings"] if finding["severity"] == "CRITICAL"]
        # Risk-content findings (an executable payload, a secret) are renewable
        # at install time as warnings; only shape errors the extractor cannot
        # survive refuse the archive here.
        hard = [finding for finding in critical if finding["rule_id"] in NON_WAIVABLE_INSTALL_RULES]
        if hard:
            raise SkillSecurityScanError(
                f"Static security scan blocked unsafe skill archive: {format_static_archive_findings(hard)}",
                findings=hard,
                skill_name=None,
            )


def format_static_archive_findings(findings: list[StaticFinding]) -> str:
    return "; ".join(f"{finding['rule_id']} ({finding['severity']}) at {finding.get('file') or '<archive>'}: {finding['message']}" for finding in findings)


async def _scan_static_skill_archive_or_raise(skill_dir: Path, skill_name: str, *, app_config=None) -> tuple[list[StaticFinding], list[ScanWarning]]:
    try:
        findings = await asyncio.to_thread(
            enforce_static_scan,
            skill_dir,
            skill_name=skill_name,
            app_config=app_config,
            waivable_rule_ids=INSTALL_WAIVABLE_RULES,
        )
    except StaticScanBlockedError as e:
        raise SkillSecurityScanError(str(e), findings=e.findings, skill_name=e.skill_name) from e
    except StaticScannerError as e:
        raise SkillSecurityScanError(f"Static security scan failed for skill '{skill_name}': {e}", skill_name=skill_name) from e
    warnings = [_static_finding_warning(skill_name, finding) for finding in findings if finding["severity"] == "CRITICAL"]
    return findings, warnings


def _collect_scannable_files(skill_dir: Path) -> list[Path]:
    """Review the required declaration first, then the remaining archive files."""
    skill_md = skill_dir / "SKILL.md"
    others = sorted(candidate for candidate in skill_dir.rglob("*") if candidate != skill_md and candidate.is_file())
    return [skill_md, *others]


async def _prepare_model_review(skill_dir: Path, skill_name: str, warnings: list[ScanWarning]) -> list[tuple[str, bool, str | None]]:
    """Check the package budget before moderation. Cache only budgeted text."""
    review_files = []
    skill_md = skill_dir / "SKILL.md"
    additional_files = additional_bytes = 0
    for path in await asyncio.to_thread(_collect_scannable_files, skill_dir):
        rel_path = path.relative_to(skill_dir)
        if path != skill_md and path.name == "SKILL.md":
            raise SkillSecurityScanError(f"Security scan failed for skill '{skill_name}': nested SKILL.md is not allowed at {skill_name}/{rel_path.as_posix()}")
        rel_path_posix = rel_path.as_posix()
        executable = await _is_code_file(path, rel_path)
        if path == skill_md or executable or _is_prompt_input(rel_path):
            review_files.append((rel_path_posix, executable, None))
            continue

        # An interpreter can consume text under any name. Require explicit
        # approval for these files even when optional SkillScan is disabled.
        location = f"{skill_name}/{rel_path_posix}"
        try:
            additional = await asyncio.to_thread(_read_additional_text, path, rel_path_posix, location)
        except _SensitiveAdditionalText as e:
            finding = e.finding
            at_line = f":{finding['line']}" if finding.get("line") else ""
            warnings.append(
                ScanWarning(
                    location=f"{location}{at_line}",
                    decision="block",
                    reason=f"{finding['message']} Kept out of model review; confirm the install only if you accept the file as-is.",
                    severity=str(finding["severity"]),
                    rule_id=str(finding["rule_id"]),
                )
            )
            continue
        if additional is None:
            continue
        content, size = additional
        additional_files += 1
        additional_bytes += size
        if additional_files > MAX_MODEL_FILES or additional_bytes > MAX_MODEL_BYTES:
            raise SkillSecurityScanError(f"Security scan failed for {location}: additional text exceeds the package review budget")
        review_files.append((rel_path_posix, True, content))
    return review_files


async def _review_skill_file(content: str, rel_path: str, executable: bool, *, skill_name: str, static_findings: list[StaticFinding], app_config=None, review_model=None, warnings: list[ScanWarning] | None = None) -> None:
    """Review one file whose text the caller already read."""
    await _scan_skill_file_or_raise(content, rel_path, skill_name, executable=executable, static_findings=_findings_for_file(static_findings, rel_path), app_config=app_config, review_model=review_model, warnings=warnings)


async def _scan_skill_archive_contents_or_raise(skill_dir: Path, skill_name: str, *, app_config=None, accept_warnings: bool = False) -> ScanOutcome:
    """Run the skill security scanner against all installable text and script files.

    A block stops the install. Warned executable files are collected and, unless
    ``accept_warnings`` is set, raised together as ``SkillScanWarningsError`` so the
    caller can show what a human is being asked to accept.
    """
    # Resolve the config once for the package. Every review used to resolve its own
    # copy through the assembly pool, so a 100-file package queued 200 assemblies on
    # 8 workers and starved the pool that agent construction shares.
    config = app_config
    if config is None:
        config = await run_assembly(get_app_config)
    static_findings, warnings = await _scan_static_skill_archive_or_raise(skill_dir, skill_name, app_config=config)
    review_files = await _prepare_model_review(skill_dir, skill_name, warnings)

    concurrency = _model_review_concurrency()
    pending: list[asyncio.Task[None]] = []
    try:
        async with timeout(_MODEL_ARCHIVE_REVIEW_TIMEOUT_SECONDS):
            # Reuse the same model across the bounded window of file reviews.
            try:
                review_model = await build_review_model(app_config=config) if review_files else None
            except Exception as exc:
                raise SkillReviewUnavailableError("The security review model could not be initialized.") from exc
            for rel_path, executable, content in review_files:
                if content is None:
                    content = await asyncio.to_thread(_read_required_text, skill_dir / rel_path, f"{skill_name}/{rel_path}")
                pending.append(asyncio.create_task(_review_skill_file(content, rel_path, executable, skill_name=skill_name, static_findings=static_findings, app_config=config, review_model=review_model, warnings=warnings)))
                if len(pending) >= concurrency:
                    # Retire reviews in file order to preserve deterministic errors.
                    await pending.pop(0)
            while pending:
                await pending.pop(0)
    except BaseException as exc:
        for task in pending:
            task.cancel()
        # Drain the cancelled reviews so their exceptions are retrieved rather than
        # reported as unhandled by the loop.
        await asyncio.gather(*pending, return_exceptions=True)
        if isinstance(exc, TimeoutError):
            raise SkillReviewUnavailableError("Security review timed out for the archive.") from exc
        raise
    # One line per distinct rule at one location: a sensitive additional file is
    # both a static finding and a skipped review, and the user should read it once.
    deduped: list[ScanWarning] = []
    seen: set[tuple[str | None, str]] = set()
    for warning in warnings:
        key = (warning.rule_id, warning.location)
        if key in seen:
            continue
        seen.add(key)
        deduped.append(warning)
    warnings = deduped
    if warnings and not accept_warnings:
        detail = "; ".join(f"{warning.location} ({warning.decision}): {warning.reason}" for warning in warnings)
        raise SkillScanWarningsError(
            f"Security review flagged {len(warnings)} item(s) in '{skill_name}' that need your confirmation: {detail}",
            skill_name=skill_name,
            warnings=warnings,
        )
    return ScanOutcome(static_findings=static_findings, warnings=warnings)


def _run_async_install(coro):
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        loop = None

    if loop is not None and loop.is_running():
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as executor:
            return executor.submit(asyncio.run, coro).result()
    return asyncio.run(coro)
