"""Administrator publication of a custom skill as a team-shared skill.

Publishing copies one package out of an administrator's private custom tree
into the managed root (``{base_dir}/skills/managed/``). Managed packages are
loaded as ``SkillCategory.PUBLIC`` with ``origin=MANAGED``, so every user sees
them in the public set, they are projected into the same
``/mnt/skills/public/<name>/`` sandbox path as release skills, and their
enabled state stays in the shared ``extensions_config.json``.

The copy is a snapshot, not a reference: the publisher's own copy can keep
evolving without changing what other users run. Re-publishing with
``overwrite`` is the only way to move a published package forward, and it keeps
the previous tree reachable until the new one is in place.

Publication metadata is written beside the packages in ``.meta/<name>.json``
rather than inside the package. A dot directory is skipped by skill discovery
and by the projection walk, so the metadata never becomes part of the package
an agent can read.
"""

from __future__ import annotations

import errno
import hashlib
import json
import logging
import os
import shutil
import tempfile
import uuid
from datetime import UTC, datetime
from pathlib import Path

from deerflow.skills.installer import (
    SkillAlreadyExistsError,
    _host_path_length,
    _host_path_limit,
    _move_staged_skill_into_reserved_target,
)
from deerflow.skills.permissions import make_skill_tree_sandbox_readable
from deerflow.skills.types import SKILL_MD_FILE

logger = logging.getLogger(__name__)

METADATA_DIRNAME = ".meta"
PUBLICATION_SCHEMA_VERSION = 1


class SkillNotPublishedError(FileNotFoundError):
    """The named skill has no published (managed) package."""


class SkillNameConflictError(SkillAlreadyExistsError):
    """A release-bundled skill already owns the name, so publishing cannot win.

    ``skills/public/`` is searched before the managed root, so a managed package
    with the same name would never be reachable. Refusing the publish keeps the
    administrator from believing they shipped something users cannot see.
    """


def managed_skills_root() -> Path:
    from deerflow.config.paths import get_paths

    return get_paths().managed_skills_dir()


def managed_skill_dir(name: str, *, root: Path | None = None) -> Path:
    return (root or managed_skills_root()) / name


def managed_skill_exists(name: str, *, root: Path | None = None) -> bool:
    return (managed_skill_dir(name, root=root) / SKILL_MD_FILE).exists()


def metadata_file(name: str, *, root: Path | None = None) -> Path:
    return (root or managed_skills_root()) / METADATA_DIRNAME / f"{name}.json"


def read_published_metadata(name: str, *, root: Path | None = None) -> dict | None:
    """Return the publication record for a managed skill, or ``None``.

    A malformed record is logged and treated as absent: the package still
    loads (its frontmatter is the source of the catalog entry), and the
    management surface only loses the provenance fields.
    """
    path = metadata_file(name, root=root)
    try:
        with path.open(encoding="utf-8") as handle:
            record = json.load(handle)
    except FileNotFoundError:
        return None
    except (OSError, json.JSONDecodeError, UnicodeDecodeError) as exc:
        logger.warning("Failed to read publication metadata %s: %s", path, exc)
        return None
    return record if isinstance(record, dict) else None


def tree_digest(root: Path) -> str:
    """Digest a package tree by relative path and file bytes."""
    digest = hashlib.sha256()
    for current, dir_names, file_names in os.walk(root):
        dir_names.sort()
        for file_name in sorted(file_names):
            path = Path(current) / file_name
            relative = path.relative_to(root).as_posix()
            digest.update(relative.encode("utf-8", errors="surrogatepass"))
            digest.update(b"\0")
            try:
                with path.open("rb") as handle:
                    for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                        digest.update(chunk)
            except OSError as exc:
                # A concurrent edit can remove a file between the walk and the
                # read; record the shape of the miss instead of failing the
                # publish over a snapshot that is changing anyway.
                digest.update(f"unreadable:{exc.errno}".encode())
            digest.update(b"\0")
    return digest.hexdigest()


def _write_metadata(record: dict, *, root: Path | None = None) -> None:
    path = metadata_file(str(record["name"]), root=root)
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(record, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=f".{path.stem}-", suffix=".json.tmp")
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
            fd = -1
            handle.write(payload)
        tmp_path.replace(path)
    except BaseException:
        if fd >= 0:
            os.close(fd)
        tmp_path.unlink(missing_ok=True)
        raise


def _delete_metadata(name: str, *, root: Path | None = None) -> None:
    metadata_file(name, root=root).unlink(missing_ok=True)


def _check_member_paths(staging_target: Path, source: Path, publication_limit: int | None) -> None:
    """Refuse a package whose staged member paths would outgrow the filesystem.

    The staging directory name lengthens every member path, so a nested file
    can hit ``ENAMETOOLONG`` while the package root still fits. ``shutil``
    wraps a child's failure in ``shutil.Error`` without an errno, so check
    before copying rather than translating afterwards.
    """
    if publication_limit is None:
        return
    if _host_path_length(staging_target) >= publication_limit:
        raise ValueError(f"Skill '{staging_target.name}' cannot be published: the temporary publication path is too long for this filesystem")
    for current, _dir_names, file_names in os.walk(source):
        for file_name in file_names:
            relative = (Path(current) / file_name).relative_to(source)
            if _host_path_length(staging_target / relative) >= publication_limit:
                raise ValueError(f"Skill '{staging_target.name}' cannot be published: the temporary publication path for '{relative.as_posix()}' is too long for this filesystem")


def _replace_published_tree(staging_target: Path, target: Path) -> None:
    """Move the staged package into place, keeping the previous tree recoverable."""
    previous: Path | None = None
    if target.exists() or target.is_symlink():
        previous = target.parent / f".replaced-{target.name}-{uuid.uuid4().hex}"
        try:
            os.rename(target, previous)
        except OSError as exc:
            if exc.errno == errno.EXDEV:
                shutil.move(str(target), str(previous))
            else:
                raise
    try:
        _move_staged_skill_into_reserved_target(staging_target, target)
    except BaseException:
        if previous is not None and previous.exists() and not target.exists():
            try:
                shutil.move(str(previous), str(target))
            except OSError:  # pragma: no cover - restore is best effort
                logger.error("Failed to restore the previous publication of %s from %s", target.name, previous, exc_info=True)
        raise
    else:
        if previous is not None and previous.exists():
            shutil.rmtree(previous, ignore_errors=True)
        make_skill_tree_sandbox_readable(target)


def publish_skill(
    source_dir: Path,
    *,
    name: str,
    published_by: str,
    builtin_root: Path,
    source_user_id: str | None = None,
    overwrite: bool = False,
    root: Path | None = None,
    scan_summary: dict | None = None,
) -> dict:
    """Copy ``source_dir`` into the managed root and record its provenance.

    ``published_by`` is whoever made the decision -- the administrator, both
    when publishing their own skill and when approving someone else's
    submission. ``source_user_id`` names the author of the bytes and defaults
    to the publisher, which is the same value for a self-publication.

    ``builtin_root`` is the release skill root (``.../skills/public``). It is
    required rather than resolved here because the storage instance that owns
    the configured root is the only authority on where built-ins live.

    The caller owns content scanning and name validation. This function is
    filesystem-only and blocking: call it from a worker thread, under the
    owning user's mutation lock so the bytes copied are the bytes that were
    scanned.
    """
    if not (source_dir / SKILL_MD_FILE).is_file():
        raise FileNotFoundError(f"Custom skill '{name}' not found.")

    managed_root = root or managed_skills_root()
    target = managed_skill_dir(name, root=managed_root)

    if (builtin_root / name / SKILL_MD_FILE).exists():
        raise SkillNameConflictError(f"A built-in skill is already named '{name}'")

    if target.exists() and not overwrite:
        raise SkillAlreadyExistsError(f"Skill '{name}' is already published")

    managed_root.mkdir(parents=True, exist_ok=True)
    publication_limit = _host_path_limit(managed_root)

    digest = tree_digest(source_dir)
    record = {
        "schema_version": PUBLICATION_SCHEMA_VERSION,
        "name": name,
        "source_user_id": source_user_id or published_by,
        "published_by": published_by,
        "published_at": datetime.now(UTC).isoformat(),
        "source_sha256": digest,
        "scan": scan_summary or {},
    }

    with tempfile.TemporaryDirectory(prefix=f".publishing-{name}-", dir=managed_root) as staging_root:
        staging_target = Path(staging_root) / name
        _check_member_paths(staging_target, source_dir, publication_limit)
        try:
            shutil.copytree(source_dir, staging_target)
        except OSError as exc:
            if exc.errno == errno.ENAMETOOLONG or getattr(exc, "winerror", None) == 206:
                raise ValueError(f"Skill '{name}' cannot be published: the path is too long for this filesystem") from exc
            raise
        _replace_published_tree(staging_target, target)

    try:
        _write_metadata(record, root=managed_root)
    except OSError:
        # The package is live; only its provenance is missing. Failing here
        # would report an unpublished skill that every user can already see.
        logger.warning("Published skill %r but could not write its publication metadata", name, exc_info=True)

    return record


def unpublish_skill(name: str, *, root: Path | None = None) -> None:
    """Remove a published package and its metadata.

    Only the managed root is touched: a release-bundled skill with the same
    name is never removed, and a user's own custom copy (including the
    publisher's) is left alone.
    """
    target = managed_skill_dir(name, root=root)
    if not target.exists():
        raise SkillNotPublishedError(f"Skill '{name}' is not published")
    shutil.rmtree(target)
    _delete_metadata(name, root=root)


__all__ = [
    "METADATA_DIRNAME",
    "SkillNameConflictError",
    "SkillNotPublishedError",
    "managed_skill_dir",
    "managed_skill_exists",
    "managed_skills_root",
    "metadata_file",
    "publish_skill",
    "read_published_metadata",
    "tree_digest",
    "unpublish_skill",
]
