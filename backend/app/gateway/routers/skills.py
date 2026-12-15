import asyncio
import json
import logging
import re
import tempfile
from collections.abc import AsyncGenerator, Callable, Coroutine
from contextlib import suppress
from pathlib import Path
from typing import Any, BinaryIO, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field, field_validator
from starlette.datastructures import FormData, Headers, UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from app.gateway.authz import (
    _AuthorizationUnavailable,
    _is_internal_caller,
    resolve_skill_authorization,
)
from app.gateway.deps import (
    get_config,
    get_current_user_from_request,
    get_optional_user_from_request,
    is_admin_user,
    require_admin_user,
)
from app.gateway.path_utils import resolve_thread_virtual_path
from app.gateway.skill_export import ExportClientDisconnected, SkillExportManifestResponse, SkillExportResponse, export_http_error, run_export_work
from deerflow.agents.lead_agent.prompt import (
    SkillCacheResetPublishError,
    clear_skills_system_prompt_cache,
    publish_skills_cache_reset,
    refresh_skills_system_prompt_cache_async,
    refresh_user_skills_system_prompt_cache_async,
)
from deerflow.config.app_config import AppConfig
from deerflow.config.extensions_config import (
    ExtensionsConfig,
    atomic_write_extensions_config,
    extensions_config_file_lock,
    extensions_config_write_lock,
    get_extensions_config,
    read_raw_extensions_config,
    reload_extensions_config,
    set_raw_skill_enabled,
    validate_raw_extensions_config,
)
from deerflow.runtime.user_context import get_effective_user_id
from deerflow.skills import Skill
from deerflow.skills import publishing as skill_publishing
from deerflow.skills import submissions as skill_submissions
from deerflow.skills.community_templates import list_skill_templates
from deerflow.skills.diagnostics import SkillLoadDiagnostic
from deerflow.skills.export import SkillExportError, build_skill_export, export_manifest
from deerflow.skills.installer import SkillAlreadyExistsError, SkillScanWarningsError, SkillSecurityScanError
from deerflow.skills.mutation_lock import custom_skill_mutation
from deerflow.skills.security_scanner import SkillReviewUnavailableError, scan_skill_content
from deerflow.skills.security_static_scanner import (
    StaticFinding,
    StaticScanBlockedError,
    StaticScannerError,
    enforce_static_scan,
)
from deerflow.skills.storage import SkillStorage, get_or_new_user_skill_storage
from deerflow.skills.types import SKILL_MD_FILE, SkillCategory, SkillOrigin, is_skill_archive_name
from deerflow.utils.atomic_write import cleanup_failed_atomic_write
from deerflow.utils.file_io import await_drained
from deerflow.utils.thread_id import ThreadId

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["skills"])

_ADMIN_REQUIRED_DETAIL = "Admin privileges required to manage skills."
_MAX_SKILL_ARCHIVE_UPLOAD_BYTES = 100 * 1024 * 1024
_MAX_SKILL_ARCHIVE_MULTIPART_OVERHEAD_BYTES = 1024 * 1024
_UPLOAD_COPY_CHUNK_BYTES = 1024 * 1024


class _SkillArchiveUploadTooLargeError(MultiPartException):
    """Abort multipart parsing while Starlette can still close spool files."""


class _BoundedSkillArchiveMultiPartParser(MultiPartParser):
    """Apply a byte limit to file parts before Starlette writes them to disk."""

    def __init__(self, headers: Headers, stream: AsyncGenerator[bytes, None], *, max_file_bytes: int) -> None:
        super().__init__(headers, stream, max_files=1, max_fields=0)
        self._max_file_bytes = max_file_bytes
        self._current_file_bytes = 0

    def on_part_begin(self) -> None:
        super().on_part_begin()
        self._current_file_bytes = 0

    def on_part_data(self, data: bytes, start: int, end: int) -> None:
        if self._current_part.file is not None:
            self._current_file_bytes += end - start
            if self._current_file_bytes > self._max_file_bytes:
                raise _SkillArchiveUploadTooLargeError(_skill_archive_upload_limit_message())
        super().on_part_data(data, start, end)


class SkillScanWarningResponse(BaseModel):
    """One finding the reviewer flagged for the user to confirm."""

    location: str = Field(..., description="Archive-relative path (with line when known) of the flagged item")
    decision: str = Field(..., description="Reviewer decision: warn or block")
    reason: str = Field(..., description="Why the reviewer flagged this item")
    severity: str = Field("HIGH", description="Finding severity: CRITICAL for a block or deterministic critical rule")
    rule_id: str | None = Field(None, description="SkillScan rule id when the warning came from a deterministic rule")


class SkillResponse(BaseModel):
    """Response model for skill information."""

    name: str = Field(..., description="Name of the skill")
    description: str = Field(..., description="Description of what the skill does")
    license: str | None = Field(None, description="License information")
    category: SkillCategory = Field(..., description="Category of the skill (public, custom, or legacy)")
    enabled: bool = Field(default=True, description="Whether this skill is enabled")
    editable: bool = Field(default=False, description="Whether this skill can be edited/deleted (true only for custom)")
    origin: SkillOrigin | None = Field(
        default=None,
        description=("For public skills: 'builtin' when the release ships it, 'managed' when an administrator published it to the team. Null for other categories."),
    )
    published_by: str | None = Field(None, description="User id of the administrator who published a managed skill")
    published_at: str | None = Field(None, description="ISO timestamp of the last publication of a managed skill")
    published: bool = Field(default=False, description="Whether a team-shared package with this name exists, even when the caller's own copy shadows it")
    scan_warnings: list[SkillScanWarningResponse] = Field(
        default_factory=list,
        description="Flagged items a human accepted at install time",
    )


class SkillsListResponse(BaseModel):
    """Response model for listing all skills."""

    skills: list[SkillResponse]


class SkillTemplateResponse(BaseModel):
    """One community skill template, ready to render as a card.

    ``prompt`` is handed to a new chat verbatim and ``slot`` marks the substring
    the composer selects, so the caller edits the part the template cannot know
    instead of rewriting the whole instruction.
    """

    id: str = Field(..., description="Stable template id used in the chat URL")
    name: str = Field(..., description="Display name of the template")
    description: str = Field(..., description="One-line summary of the skill it builds")
    category: str = Field(..., description="Grouping label shown on the card")
    skill_name: str = Field(..., description="Name the generated skill is expected to have")
    prompt: str = Field(..., description="Instruction prefilled into the composer")
    slot: str = Field(..., description="Substring of prompt the composer selects for editing")
    installed: bool = Field(default=False, description="Whether a skill with skill_name is already visible to the caller")


class SkillTemplatesResponse(BaseModel):
    templates: list[SkillTemplateResponse]


class SkillDiagnosticsResponse(BaseModel):
    diagnostics: list[SkillLoadDiagnostic]


class SkillUpdateRequest(BaseModel):
    """Request model for updating a skill."""

    enabled: bool = Field(..., description="Whether to enable or disable the skill")


class SkillInstallRequest(BaseModel):
    """Request model for installing a skill from a .skill file."""

    thread_id: ThreadId = Field(..., description="The thread ID where the .skill file is located")
    path: str = Field(..., description="Virtual path to the .skill file (e.g., mnt/user-data/outputs/my-skill.skill)")
    accept_warnings: bool = Field(
        default=False,
        description="Install even though the security review flagged executable files. The first attempt answers 409 with those files.",
    )


class SkillInstallResponse(BaseModel):
    """Response model for skill installation."""

    success: bool = Field(..., description="Whether the installation was successful")
    skill_name: str = Field(..., description="Name of the installed skill")
    message: str = Field(..., description="Installation result message")
    scan_warnings: list[SkillScanWarningResponse] = Field(
        default_factory=list,
        description="Flagged items the caller accepted for this install",
    )


class SkillReloadResponse(BaseModel):
    """Response model for skill cache invalidation."""

    success: bool = Field(..., description="Whether the skill caches were invalidated")
    scope: Literal["shared_config", "process"] = Field(
        ...,
        description="Whether the reset was published through the shared extensions-config directory (every Gateway process mounting it rescans on its next prompt build) or only reached this process",
    )
    message: str = Field(..., description="Human-readable reload status")


class CustomSkillContentResponse(SkillResponse):
    content: str = Field(..., description="Raw SKILL.md content")


class CustomSkillUpdateRequest(BaseModel):
    content: str = Field(..., description="Replacement SKILL.md content")


class CustomSkillHistoryResponse(BaseModel):
    history: list[dict]


class SkillRollbackRequest(BaseModel):
    history_index: int = Field(default=-1, description="History entry index to restore from, defaulting to the latest change.")

    @field_validator("history_index", mode="before")
    @classmethod
    def reject_boolean_history_index(cls, value: object) -> object:
        if isinstance(value, bool):
            raise ValueError("Boolean values are invalid for history_index")
        return value


class SkillPublishRequest(BaseModel):
    """Request model for publishing a custom skill to the team-shared set."""

    overwrite: bool = Field(
        default=False,
        description="Replace an already published skill of the same name. Without it, publishing an existing name is a 409.",
    )


class SkillPublishResponse(BaseModel):
    """Result of publishing (or re-publishing) one skill to the team."""

    success: bool = Field(..., description="Whether the publication was applied")
    skill_name: str = Field(..., description="Name of the published skill")
    published_by: str | None = Field(None, description="User id of the publishing administrator")
    published_at: str | None = Field(None, description="ISO timestamp of this publication")
    overwritten: bool = Field(default=False, description="Whether an earlier publication was replaced")


class SkillSubmissionReviewSummary(BaseModel):
    """Bounded review outcome shown to the reviewer and the submitter."""

    blockers: int = Field(default=0, description="Findings that make the package unsafe to share")
    errors: int = Field(default=0, description="Findings that usually need a fix before sharing")
    warnings: int = Field(default=0, description="Advisory findings")
    infos: int = Field(default=0, description="Informational findings")
    findings: list[dict[str, Any]] = Field(default_factory=list, description="Capped list of findings, most severe first")
    truncated: bool = Field(default=False, description="Whether the findings list was shortened")


class SkillSubmissionResponse(BaseModel):
    """One entry of the review queue."""

    id: str = Field(..., description="Submission id")
    skill_name: str = Field(..., description="Name of the submitted skill")
    status: Literal["pending", "approved", "rejected"] = Field(..., description="Queue state")
    submitted_by: str = Field(..., description="User id of the submitter")
    submitted_at: str = Field(..., description="ISO timestamp of the submission")
    note: str | None = Field(None, description="Optional message the submitter attached")
    review: SkillSubmissionReviewSummary | None = Field(
        None,
        description="Scan of the stored snapshot; null while the submission has not been scanned",
    )
    decided_at: str | None = Field(None, description="ISO timestamp of the decision")
    decided_by: str | None = Field(None, description="User id of the reviewing administrator")
    reason: str | None = Field(None, description="Why the submission was rejected")


class SkillSubmissionListResponse(BaseModel):
    """The submissions the caller may see."""

    submissions: list[SkillSubmissionResponse] = Field(default_factory=list)


class SkillSubmitRequest(BaseModel):
    note: str | None = Field(None, max_length=2000, description="Optional message for the reviewer")


class SkillSubmissionApproveRequest(BaseModel):
    overwrite: bool = Field(default=False, description="Replace a team-shared skill of the same name that is already published")
    note: str | None = Field(None, max_length=2000, description="Optional message recorded with the decision")


class SkillSubmissionRejectRequest(BaseModel):
    reason: str = Field(..., min_length=1, max_length=2000, description="Why the submission is refused; shown to the submitter")


# Custom-skill mutations (edit, delete, rollback) each span three steps —
# read the content being replaced, write the new content, append the history
# entry. Those steps must not interleave between two requests: a request that
# reads its predecessor, loses the CPU, and writes later silently overwrites
# the winner's revision while recording the stale predecessor in history,
# making the overwritten revision unreachable by rollback. Running each
# mutation's steps inside one worker-thread function does not make them a
# critical section — two requests can both be inside their own workers — so
# the cooperating mutation paths share a lock around the whole sequence.
# That lock is deerflow.skills.mutation_lock.custom_skill_mutation, which the
# agent's skill_manage tool holds as well.


def _read_scan_warnings_map(skills: list[Skill]) -> dict[str, list[dict[str, str]]]:
    """Read accepted-warning sidecars for the caller's own skills, off the loop."""
    from deerflow.skills.installer import read_scan_warnings

    found: dict[str, list[dict[str, str]]] = {}
    for skill in skills:
        if skill.category not in {SkillCategory.CUSTOM, SkillCategory.LEGACY}:
            continue
        warnings = read_scan_warnings(skill.skill_dir)
        if warnings:
            found[skill.name] = warnings
    return found


def _skill_to_response(skill: Skill, *, scan_warnings: list[dict[str, str]] | None = None) -> SkillResponse:
    """Convert a Skill object to a SkillResponse."""
    is_public = skill.category == SkillCategory.PUBLIC
    return SkillResponse(
        name=skill.name,
        description=skill.description,
        license=skill.license,
        category=skill.category,
        enabled=skill.enabled,
        editable=skill.category == SkillCategory.CUSTOM,
        origin=skill.origin if is_public else None,
        published_by=skill.published_by if is_public else None,
        published_at=skill.published_at if is_public else None,
        published=skill.published,
        scan_warnings=[SkillScanWarningResponse(**warning) for warning in (scan_warnings or [])],
    )


def _submission_to_response(record: dict[str, Any]) -> SkillSubmissionResponse:
    """Convert a queue record to its API shape."""
    decision = record.get("decision") if isinstance(record.get("decision"), dict) else {}
    review = record.get("review") if isinstance(record.get("review"), dict) else None
    return SkillSubmissionResponse(
        id=str(record.get("id") or ""),
        skill_name=str(record.get("skill_name") or ""),
        status=record.get("status") if record.get("status") in {"pending", "approved", "rejected"} else "pending",
        submitted_by=str(record.get("submitted_by") or ""),
        submitted_at=str(record.get("submitted_at") or ""),
        note=record.get("note"),
        review=SkillSubmissionReviewSummary(**review) if review is not None else None,
        decided_at=decision.get("decided_at"),
        decided_by=decision.get("reviewer"),
        reason=decision.get("reason"),
    )


def _review_findings_for_http(review: dict[str, Any]) -> list[dict[str, Any]]:
    """Re-shape review findings into the security-finding contract clients parse."""
    findings = review.get("findings") if isinstance(review.get("findings"), list) else []
    return [
        {
            "rule_id": finding.get("rule_id") or "",
            "severity": finding.get("severity") or "warning",
            "file": finding.get("path"),
            "line": finding.get("line"),
            "message": finding.get("message") or "",
            "remediation": finding.get("remediation"),
        }
        for finding in findings
        if isinstance(finding, dict)
    ]


def _static_scan_http_detail(error: StaticScanBlockedError) -> dict:
    return {
        "message": str(error),
        "skill_name": error.skill_name,
        "findings": error.findings,
    }


async def _scan_static_skill_markdown_or_raise(skill_name: str, content: str, *, app_config: AppConfig) -> list[StaticFinding]:
    def _scan_markdown() -> list[StaticFinding]:
        with tempfile.TemporaryDirectory() as tmp:
            skill_dir = Path(tmp) / skill_name
            skill_dir.mkdir(parents=True)
            # The static scan must see the bytes the caller submitted: on
            # Windows a default text write stores CRLF, so the scan would judge
            # text that never reaches the skill file.
            (skill_dir / SKILL_MD_FILE).write_text(content, encoding="utf-8", newline="")
            return enforce_static_scan(skill_dir, skill_name=skill_name, app_config=app_config)

    try:
        return await asyncio.to_thread(_scan_markdown)
    except StaticScanBlockedError as e:
        raise HTTPException(status_code=400, detail=_static_scan_http_detail(e)) from e
    except StaticScannerError as e:
        raise HTTPException(status_code=400, detail=f"Static security scan failed for skill '{skill_name}': {e}") from e


def _get_user_skill_storage(config: AppConfig) -> SkillStorage:
    """Return a user-scoped skill storage for custom skill operations.

    Uses the effective user_id from the request context (set by auth middleware).
    For public skill reads, the global singleton storage is still used.
    """
    return get_or_new_user_skill_storage(get_effective_user_id(), app_config=config)


async def _drain_skill_mutation[T](op: str, persist: Callable[[], Coroutine[Any, Any, T]]) -> T:
    """Run one skill mutation tail drained, logging failures cancellation would swallow.

    ``await_drained`` consumes the drained task's exception before re-raising a
    caller cancellation, which would make a cancelled-then-failed mutation
    silent (the managed-models precedent). Skill archives and history records
    carry user data, so only the exception type is logged — full detail is
    re-raised to the endpoint handlers for connected callers. Caller-facing
    4xx ``HTTPException`` contracts stay unlogged.
    """
    try:
        return await persist()
    except HTTPException as exc:
        if exc.status_code >= 500:
            logger.error("Skills %s failed inside the drained mutation tail (HTTP %d)", op, exc.status_code)
        raise
    except Exception as exc:
        logger.error("Skills %s failed inside the drained mutation tail (%s)", op, type(exc).__name__)
        raise


async def _publish_skills_cache_reset(user_id: str | None) -> str | None:
    """Publish the shared skills cache reset marker off the event loop.

    Every caller runs this at the end of a tail wrapped in
    ``await_drained(_drain_skill_mutation(...))`` -- the install, edit, delete,
    rollback and toggle tails, and the ``/skills/reload`` refresh -- after the
    change is durable on disk and this process has refreshed its own prompt
    caches. The drain is what keeps a cancelled caller from skipping this step
    and leaving peer Gateway processes serving the previous skill set; a call
    outside such a tail would not have that guarantee. ``user_id`` scopes the
    reset to one user's custom skills; ``None`` retires every user's caches
    (public-skill state and whole-catalog reloads). Path resolution, the
    sidecar lock and the atomic replace are filesystem work.

    Failures surface as :class:`SkillCacheResetPublishError` (never an
    ``OSError``), so the handlers' ``FileNotFoundError -> 404`` and
    ``ValueError -> 400`` mappings cannot claim a successfully applied change
    was not found; every handler reports it through its generic 500 branch.
    """
    return await asyncio.to_thread(publish_skills_cache_reset, user_id=user_id)


def _assert_extensions_config_readable() -> None:
    """Raise when the extensions config exists but cannot be read.

    The storage layer fails closed on an unreadable config (every skill stays
    listed, none is enabled), which keeps the runtime activation gate safe
    without taking the listing down. The read surface must stay loud instead:
    the ``enabled`` column it reports is derived from this config, so serving
    a degraded list would present a broken deployment as a legitimately empty
    one. The raised error reaches each handler's generic 500 branch, which
    keeps the host path in the server log and out of the response body.
    """
    ExtensionsConfig.from_file()


def _load_user_skills(config: AppConfig) -> list[Skill]:
    """Load every skill visible to the caller's storage, enabled or not.

    Blocking filesystem IO: always call this via ``asyncio.to_thread``.
    Resolving the user-scoped storage builds absolute paths, and
    ``load_skills`` walks every public and custom skill directory and parses
    each ``SKILL.md`` -- work that scales with the number of installed skills
    (#5747 moved the same call off the loop for ``get_custom_skill``).
    """
    _assert_extensions_config_readable()
    return _get_user_skill_storage(config).load_skills(enabled_only=False)


def _copy_uploaded_skill_archive(source: BinaryIO) -> Path:
    """Copy an uploaded archive to a bounded temporary file off the event loop.

    A size-limit or read failure is the error the caller sees. Removing the
    partial temporary is best-effort and must not replace that error.
    """
    destination: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(prefix="deerflow-skill-", suffix=".skill", delete=False) as target:
            destination = Path(target.name)
            total = 0
            while chunk := source.read(_UPLOAD_COPY_CHUNK_BYTES):
                total += len(chunk)
                if total > _MAX_SKILL_ARCHIVE_UPLOAD_BYTES:
                    raise _SkillArchiveUploadTooLargeError(_skill_archive_upload_limit_message())
                target.write(chunk)
        return destination
    except Exception:
        if destination is not None:
            cleanup_failed_atomic_write(destination)
        raise


def _skill_archive_upload_limit_message() -> str:
    return f"Skill archive exceeds the {_MAX_SKILL_ARCHIVE_UPLOAD_BYTES // (1024 * 1024)} MiB upload limit"


async def _bounded_skill_archive_request_stream(request: Request) -> AsyncGenerator[bytes, None]:
    """Reject oversized multipart bodies while they are still being received."""
    request_limit = _MAX_SKILL_ARCHIVE_UPLOAD_BYTES + _MAX_SKILL_ARCHIVE_MULTIPART_OVERHEAD_BYTES
    content_length = request.headers.get("content-length")
    if content_length is not None:
        try:
            declared_length = int(content_length)
        except ValueError:
            declared_length = None
        if declared_length is not None and declared_length > request_limit:
            raise _SkillArchiveUploadTooLargeError(_skill_archive_upload_limit_message())

    received = 0
    async for chunk in request.stream():
        received += len(chunk)
        if received > request_limit:
            raise _SkillArchiveUploadTooLargeError(_skill_archive_upload_limit_message())
        yield chunk


async def _parse_skill_archive_form(request: Request) -> FormData:
    content_type = request.headers.get("content-type", "")
    media_type = content_type.partition(";")[0].strip().casefold()
    if media_type != "multipart/form-data":
        raise HTTPException(status_code=422, detail="Expected a multipart form upload")

    parser = _BoundedSkillArchiveMultiPartParser(
        request.headers,
        _bounded_skill_archive_request_stream(request),
        max_file_bytes=_MAX_SKILL_ARCHIVE_UPLOAD_BYTES,
    )
    return await parser.parse()


async def _install_skill_archive(archive_path: Path, config: AppConfig, *, accept_warnings: bool = False) -> SkillInstallResponse:
    async def _persist_install() -> SkillInstallResponse:
        # A cold user-scoped storage resolves the project root and builds
        # absolute paths on construction: blocking filesystem IO.
        storage = await asyncio.to_thread(_get_user_skill_storage, config)
        result = await storage.ainstall_skill_from_archive(archive_path, accept_warnings=accept_warnings)
        # The install, its prompt-cache refresh and the shared reset marker
        # settle as one drained unit: a cancelled caller must not leave the
        # freshly installed skill absent from (or a stale one still present in)
        # the skills prompt cache of this or any peer Gateway process.
        user_id = get_effective_user_id()
        await refresh_user_skills_system_prompt_cache_async(user_id)
        await _publish_skills_cache_reset(user_id)
        return SkillInstallResponse(**result)

    try:
        return await await_drained(_drain_skill_mutation("install", _persist_install))
    except SkillCacheResetPublishError as e:
        # The skill is installed; only the cross-replica publication failed.
        # Not an OSError, so it would reach the generic 500 below anyway; the
        # explicit clause pins that contract next to the 404/400 mappings and
        # records that the install itself succeeded.
        logger.error("Skill installed but the shared cache reset could not be published", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to install skill: {str(e)}") from e
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except SkillAlreadyExistsError as e:
        raise HTTPException(status_code=409, detail=str(e)) from e
    except SkillReviewUnavailableError as e:
        raise HTTPException(
            status_code=503,
            detail={"code": "skill_review_unavailable", "message": "Skill security review is unavailable or timed out. Check the review model and try again."},
        ) from e
    except SkillScanWarningsError as e:
        # Not a rejection: the caller may resend with accept_warnings=true once a
        # human has read the flagged files. A 400 would read as "malformed package"
        # and leave no way forward, which is what made marketplace packages fail.
        raise HTTPException(
            status_code=409,
            detail={
                "code": "skill_scan_warnings",
                "message": str(e),
                "skill_name": e.skill_name,
                "warnings": [warning.as_dict() for warning in e.warnings],
            },
        ) from e
    except SkillSecurityScanError as e:
        if e.findings:
            raise HTTPException(
                status_code=400,
                detail={
                    "message": str(e),
                    "skill_name": e.skill_name,
                    "findings": e.findings,
                },
            ) from e
        raise HTTPException(status_code=400, detail=str(e)) from e
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except HTTPException:
        raise
    except Exception as e:
        logger.error("Failed to install skill: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to install skill: {str(e)}") from e


async def _filter_visible_skills(
    request: Request,
    config: AppConfig,
    skills: list[Skill],
) -> list[Skill]:
    """Apply the per-caller skill visibility filter (mirrors ``list_models``).

    Anonymous callers are not filtered. Provider resolution or decision
    errors follow ``authorization.fail_closed``: fail-closed returns an
    empty list (nothing visible), fail-open returns the unfiltered input.
    """
    fail_closed = config.authorization.fail_closed

    user = await get_optional_user_from_request(request)
    if user is None:
        return skills

    try:
        provider, principal = await asyncio.to_thread(resolve_skill_authorization, user, is_internal=_is_internal_caller(request, user))
    except _AuthorizationUnavailable as exc:
        return [] if exc.fail_closed else skills

    if provider is None or principal is None:
        return skills

    try:
        allowed_names = provider.filter_resources(principal, "skill", [skill.name for skill in skills])
        if not isinstance(allowed_names, list) or any(not isinstance(name, str) for name in allowed_names):
            raise TypeError("AuthorizationProvider.filter_resources must return list[str]")
        allowed_set = set(allowed_names)
        return [skill for skill in skills if skill.name in allowed_set]
    except Exception:
        logger.warning("Authorization provider failed while filtering skills", exc_info=True)
        return [] if fail_closed else skills


@router.get(
    "/skills",
    response_model=SkillsListResponse,
    summary="List All Skills",
    description=("Retrieve a list of all available skills from both public and custom directories. When authorization is enabled, only skills visible to the caller's role are returned."),
)
async def list_skills(request: Request, config: AppConfig = Depends(get_config)) -> SkillsListResponse:
    """List all skills visible to the caller.

    Uses user-scoped storage: loads public (global) + custom (user-level +
    fallback) skills.

    When ``authorization.enabled`` is true, only skills the caller's role may
    see are returned (filtered via ``provider.filter_resources`` with
    ``resource_type="skill"``, mirroring ``list_models``). A provider error
    yields an empty list (fail-closed) or all skills (fail-open).
    """
    try:
        skills = await asyncio.to_thread(_load_user_skills, config)
    except Exception as e:
        logger.error(f"Failed to load skills: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to load skills.") from e

    visible_skills = await _filter_visible_skills(request, config, skills)

    scan_warnings_by_name = await asyncio.to_thread(_read_scan_warnings_map, visible_skills)
    return SkillsListResponse(skills=[_skill_to_response(skill, scan_warnings=scan_warnings_by_name.get(skill.name)) for skill in visible_skills])


@router.get(
    "/skills/community/templates",
    response_model=SkillTemplatesResponse,
    summary="List Community Skill Templates",
    description=(
        "Return the built-in skill templates shown in the community tab. A template is a prepared "
        "prompt, not an installable package: adding one opens a new chat with that prompt so the agent "
        "can build the skill through skill-creator. ``installed`` is true when a skill with the "
        "template's declared name is already visible to the caller."
    ),
)
async def list_community_skill_templates(request: Request, config: AppConfig = Depends(get_config)) -> SkillTemplatesResponse:
    # Reading the catalog is not a mutation and holds no lock. The installed
    # probe walks the caller's skill tree, so it runs off the loop like every
    # other skill listing.
    await get_current_user_from_request(request)
    templates = list_skill_templates()
    try:
        installed = {skill.name for skill in await asyncio.to_thread(_load_user_skills, config)}
    except Exception as e:
        # A failed probe must not take the catalog down with it: reporting
        # "nothing installed" is recoverable, an empty community tab is not.
        logger.warning("Could not resolve installed skills for the template catalog: %s", e)
        installed = set()
    return SkillTemplatesResponse(templates=[SkillTemplateResponse(**template, installed=template["skill_name"] in installed) for template in templates])


@router.post(
    "/skills/install",
    response_model=SkillInstallResponse,
    summary="Install Skill",
    description=(
        "Install a skill from a .skill or .zip archive (both are ZIP containers) located in the caller's "
        "thread user-data directory. The skill is written to the caller's own custom skills; archives are "
        "never installed into another user's set."
    ),
)
async def install_skill(request: Request, body: SkillInstallRequest, config: AppConfig = Depends(get_config)) -> SkillInstallResponse:
    # Installing is a per-user write, not a shared-state mutation: the archive is
    # read from the caller's own thread storage and the target directory comes
    # from the caller's identity, so opening this to every signed-in user cannot
    # cross tenant boundaries. The static and model scans still gate the content
    # before it reaches the caller's custom tree.
    await get_current_user_from_request(request)
    try:
        skill_file_path = resolve_thread_virtual_path(body.thread_id, body.path)
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    return await _install_skill_archive(skill_file_path, config, accept_warnings=body.accept_warnings)


@router.post(
    "/skills/install/upload",
    response_model=SkillInstallResponse,
    summary="Upload and Install Skill",
    description="Upload a local .skill or .zip archive and install it for the current user.",
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["archive"],
                        "properties": {"archive": {"type": "string", "format": "binary"}},
                    }
                }
            },
        }
    },
)
async def upload_and_install_skill(
    request: Request,
    accept_warnings: bool = False,
    config: AppConfig = Depends(get_config),
) -> SkillInstallResponse:
    # Same per-user write as /skills/install: every signed-in user installs into
    # their own custom skills. Authenticate before reading the multipart body so
    # anonymous callers are rejected without buffering an upload.
    await get_current_user_from_request(request)

    form: FormData | None = None
    temporary_path: Path | None = None
    try:
        form = await _parse_skill_archive_form(request)
        archive = form.get("archive")
        if not isinstance(archive, UploadFile):
            raise HTTPException(status_code=422, detail="Multipart field 'archive' must contain a file")

        filename = archive.filename or ""
        if not is_skill_archive_name(filename):
            raise HTTPException(status_code=400, detail="Skill archive filename must end with .skill or .zip")

        await archive.seek(0)
        temporary_path = await asyncio.to_thread(_copy_uploaded_skill_archive, archive.file)
        return await _install_skill_archive(temporary_path, config, accept_warnings=accept_warnings)
    except _SkillArchiveUploadTooLargeError as e:
        raise HTTPException(status_code=413, detail=e.message) from e
    except MultiPartException as e:
        raise HTTPException(status_code=400, detail=e.message) from e
    finally:
        # Discard before close. SpooledTemporaryFile.close can raise while
        # flushing, which would mask the install outcome and skip the discard.
        if temporary_path is not None:
            await asyncio.to_thread(cleanup_failed_atomic_write, temporary_path)
        if form is not None:
            with suppress(Exception):
                await form.close()


@router.post(
    "/skills/reload",
    response_model=SkillReloadResponse,
    summary="Reload Skills",
    description=(
        "Invalidate skill prompt caches for all users, then publish a reset marker beside the shared extensions config so every Gateway process "
        "mounting that directory rescans the configured skill directories before its next prompt build. Running tasks are unaffected."
    ),
)
async def reload_skills(request: Request) -> SkillReloadResponse:
    """Invalidate skill prompt caches after external file changes.

    The local refresh runs first; the shared marker is published only once it
    succeeded, and a publication failure is a server error. A ``200`` therefore
    never means that only the handling process was refreshed. The refresh and
    the publication run as one drained tail, like every other mutation in this
    router: a caller that disconnects between the two cannot leave peer
    processes serving the old skill set -- the one outcome this operator hook
    for external mount writes exists to prevent. Without a resolvable
    extensions config path there is no shared directory to publish into and
    the response reports ``scope="process"``.
    """
    await require_admin_user(request, detail=_ADMIN_REQUIRED_DETAIL)

    async def _refresh_and_publish() -> str | None:
        await refresh_skills_system_prompt_cache_async()
        return await _publish_skills_cache_reset(None)

    try:
        generation = await await_drained(_drain_skill_mutation("reload", _refresh_and_publish))
    except Exception as exc:
        logger.exception("Failed to invalidate skills cache")
        raise HTTPException(status_code=500, detail="Failed to invalidate skills cache.") from exc

    if generation is None:
        return SkillReloadResponse(
            success=True,
            scope="process",
            message="Skill caches invalidated; subsequent runs in this Gateway process will rescan the latest skills.",
        )
    return SkillReloadResponse(
        success=True,
        scope="shared_config",
        message="Skill cache reset published through the shared config directory; subsequent runs in every Gateway process sharing it will rescan the latest skills.",
    )


@router.get(
    "/skills/custom",
    response_model=SkillsListResponse,
    summary="List Custom Skills",
    description=("Retrieve the caller's user-owned custom skills. When authorization is enabled, only skills visible to the caller's role are returned."),
)
async def list_custom_skills(request: Request, config: AppConfig = Depends(get_config)) -> SkillsListResponse:
    """List only user-owned custom skills (SkillCategory.CUSTOM).

    Legacy shared skills (SkillCategory.LEGACY) are NOT included here —
    they are read-only and appear in the full ``list_skills`` endpoint.
    The frontend should use ``list_skills`` to display all available
    skills including legacy ones.

    When ``authorization.enabled`` is true, the same per-caller visibility
    filter as ``list_skills`` applies — without it this endpoint would
    surface names the main listing hides.
    """
    try:
        skills = [skill for skill in await asyncio.to_thread(_load_user_skills, config) if skill.category == SkillCategory.CUSTOM]
        visible_skills = await _filter_visible_skills(request, config, skills)
        return SkillsListResponse(skills=[_skill_to_response(skill) for skill in visible_skills])
    except Exception as e:
        logger.error("Failed to list custom skills: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to list custom skills.") from e


@router.get("/skills/diagnostics/custom", response_model=SkillDiagnosticsResponse, summary="List Owned Custom Skill YAML Errors")
async def list_custom_skill_diagnostics(request: Request, response: Response, config: AppConfig = Depends(get_config)) -> SkillDiagnosticsResponse:
    await require_admin_user(request, detail=_ADMIN_REQUIRED_DETAIL)
    response.headers["Cache-Control"] = "no-store"

    def scan() -> list[SkillLoadDiagnostic]:
        return _get_user_skill_storage(config).load_custom_skill_diagnostics()

    try:
        return SkillDiagnosticsResponse(diagnostics=await asyncio.to_thread(scan))
    except Exception as exc:
        logger.error("Failed to load custom skill diagnostics (%s)", type(exc).__name__)
        raise HTTPException(status_code=500, detail="Failed to load custom skill diagnostics.") from exc


@router.get("/skills/custom/{skill_name}/export-manifest", response_model=SkillExportManifestResponse, response_model_exclude_unset=True, summary="Preview Custom Skill Export")
async def preview_custom_skill_export(skill_name: str, request: Request, response: Response, config: AppConfig = Depends(get_config)) -> SkillExportManifestResponse | Response:
    await require_admin_user(request, detail=_ADMIN_REQUIRED_DETAIL)
    try:
        result, lease = await run_export_work(lambda cancel: export_manifest(_get_user_skill_storage(config), skill_name, cancel), request)
    except ExportClientDisconnected:
        return Response(status_code=204)
    except SkillExportError as error:
        raise export_http_error(error) from error
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(500, detail={"code": "skill_export_failed", "message": "Could not prepare the skill export."}) from None
    try:
        response.headers["Cache-Control"] = "private, no-store"
        return SkillExportManifestResponse.model_validate(result)
    finally:
        lease.release()


@router.get("/skills/custom/{skill_name}/export", summary="Download Custom Skill Archive")
async def download_custom_skill_export(
    skill_name: str,
    request: Request,
    expected_revision: str = Query(..., pattern=r"^[a-f0-9]{64}$"),
    config: AppConfig = Depends(get_config),
) -> Response:
    await require_admin_user(request, detail=_ADMIN_REQUIRED_DETAIL)
    try:
        archive, lease = await run_export_work(lambda cancel: build_skill_export(_get_user_skill_storage(config), skill_name, expected_revision, cancel), request)
    except ExportClientDisconnected:
        return Response(status_code=204)
    except SkillExportError as error:
        raise export_http_error(error) from error
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(500, detail={"code": "skill_export_failed", "message": "Could not prepare the skill export."}) from None
    return SkillExportResponse(archive, skill_name, lease)


@router.get("/skills/custom/{skill_name}", response_model=CustomSkillContentResponse, summary="Get Custom Skill Content")
async def get_custom_skill(skill_name: str, request: Request, config: AppConfig = Depends(get_config)) -> CustomSkillContentResponse:
    await require_admin_user(request, detail=_ADMIN_REQUIRED_DETAIL)
    return await _read_custom_skill_response(skill_name, config)


async def _read_custom_skill_response(skill_name: str, config: AppConfig) -> CustomSkillContentResponse:
    try:
        skill_name = skill_name.replace("\r\n", "").replace("\n", "")

        def _load_response_parts() -> tuple[Skill | None, str | None]:
            # Worker thread: load_skills walks every skill directory and
            # read_custom_skill opens SKILL.md — blocking filesystem IO that
            # scales with the number of installed skills (#5747).
            storage = _get_user_skill_storage(config)
            skills = storage.load_skills(enabled_only=False)
            skill = next((s for s in skills if s.name == skill_name and s.category == SkillCategory.CUSTOM), None)
            if skill is None:
                return None, None
            return skill, storage.read_custom_skill(skill_name)

        skill, content = await asyncio.to_thread(_load_response_parts)
        if skill is None:
            raise HTTPException(status_code=404, detail=f"Custom skill '{skill_name}' not found")
        return CustomSkillContentResponse(**_skill_to_response(skill).model_dump(), content=content)
    except HTTPException:
        raise
    except Exception as e:
        logger.error("Failed to get custom skill %s: %s", skill_name, e, exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to get custom skill: {str(e)}")


@router.put("/skills/custom/{skill_name}", response_model=CustomSkillContentResponse, summary="Edit Custom Skill")
async def update_custom_skill(skill_name: str, body: CustomSkillUpdateRequest, request: Request, config: AppConfig = Depends(get_config)) -> CustomSkillContentResponse:
    await require_admin_user(request, detail=_ADMIN_REQUIRED_DETAIL)
    try:
        skill_name = skill_name.replace("\r\n", "").replace("\n", "")

        def _check_editable_content() -> SkillStorage:
            # Worker thread: storage construction, the editability probes, and
            # the frontmatter validation (which round-trips the draft through a
            # temporary directory) are blocking filesystem IO — the same rule
            # rollback_custom_skill applies before its scan.
            storage = _get_user_skill_storage(config)
            storage.ensure_custom_skill_is_editable(skill_name)
            storage.validate_skill_markdown_content(skill_name, body.content)
            return storage

        storage = await asyncio.to_thread(_check_editable_content)
        static_findings = await _scan_static_skill_markdown_or_raise(skill_name, body.content, app_config=config)
        scan = await scan_skill_content(body.content, executable=False, location=f"{skill_name}/{SKILL_MD_FILE}", app_config=config, static_findings=static_findings)
        if scan.decision == "block":
            raise HTTPException(status_code=400, detail=f"Security scan blocked the edit: {scan.reason}")

        async def _persist_edit() -> None:
            def _write_and_record() -> None:
                # The write and its history entry must settle together, and the
                # prompt cache must not stay stale behind them: a cancelled caller
                # drains the whole mutation tail instead of cutting it mid-sequence.
                # The read → write → append sequence runs under the owning
                # user's mutation lock so a concurrent edit cannot land between
                # the predecessor read and the write: prev_content must record
                # what this mutation actually overwrites, or the overwritten
                # revision silently drops out of the history chain and becomes
                # unreachable by rollback.
                with custom_skill_mutation(storage):
                    prev_content = storage.read_custom_skill(skill_name)
                    storage.write_custom_skill(skill_name, SKILL_MD_FILE, body.content)
                    storage.append_history(
                        skill_name,
                        {
                            "action": "human_edit",
                            "author": "human",
                            "thread_id": None,
                            "file_path": SKILL_MD_FILE,
                            "prev_content": prev_content,
                            "new_content": body.content,
                            "scanner": {"decision": scan.decision, "reason": scan.reason, "static_findings": static_findings},
                        },
                    )

            await asyncio.to_thread(_write_and_record)
            user_id = get_effective_user_id()
            await refresh_user_skills_system_prompt_cache_async(user_id)
            await _publish_skills_cache_reset(user_id)

        await await_drained(_drain_skill_mutation("edit", _persist_edit))
        return await _read_custom_skill_response(skill_name, config)
    except HTTPException:
        raise
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error("Failed to update custom skill %s: %s", skill_name, e, exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to update custom skill: {str(e)}")


@router.delete(
    "/skills/custom/{skill_name}",
    summary="Delete Custom Skill",
    description="Delete one of the caller's own custom skills. Public, legacy and managed integration skills are rejected: only the caller's own custom tree is writable.",
)
async def delete_custom_skill(skill_name: str, request: Request, config: AppConfig = Depends(get_config)) -> dict[str, bool]:
    # Open to every authenticated user: the storage is built from
    # ``get_effective_user_id()``, so the deletion can only reach the caller's
    # own ``users/<id>/skills/custom/`` tree. ``ensure_custom_skill_is_editable``
    # rejects public, legacy-shared and integration skills before any removal,
    # which keeps this from becoming a way to delete shared content.
    await get_current_user_from_request(request)
    try:
        skill_name = skill_name.replace("\r\n", "").replace("\n", "")
        # Reject a malformed name (400 below) before the drained tail: failing
        # there first takes the owner's mutation lock and logs a caller error.
        SkillStorage.validate_skill_name(skill_name)
        # A cold user-scoped storage resolves the project root and builds
        # absolute paths on construction: blocking filesystem IO.
        storage = await asyncio.to_thread(_get_user_skill_storage, config)

        async def _persist_delete() -> None:
            # Same cancellation contract as the edit and rollback tails: the
            # deletion and its history record settle before a cancelled caller
            # unwinds, and the prompt cache reflects the removal. The deletion
            # joins the owning user's mutation lock so it cannot interleave with
            # a concurrent edit or rollback's read → write → append sequence.
            def _delete_and_record() -> None:
                with custom_skill_mutation(storage):
                    storage.delete_custom_skill(
                        skill_name,
                        history_meta={
                            "action": "human_delete",
                            "author": "human",
                            "thread_id": None,
                            "file_path": SKILL_MD_FILE,
                            "prev_content": None,
                            "new_content": None,
                            "scanner": {"decision": "allow", "reason": "Deletion requested."},
                        },
                    )

            await asyncio.to_thread(_delete_and_record)
            user_id = get_effective_user_id()
            await refresh_user_skills_system_prompt_cache_async(user_id)
            await _publish_skills_cache_reset(user_id)

        await await_drained(_drain_skill_mutation("delete", _persist_delete))
        return {"success": True}
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error("Failed to delete custom skill %s: %s", skill_name, e, exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to delete custom skill: {str(e)}")


@router.post(
    "/skills/{skill_name}/publish",
    response_model=SkillPublishResponse,
    summary="Publish Skill To Team",
    description=(
        "Snapshot one of the caller's own custom skills into the team-shared set. Every user then sees it as a public "
        "skill, read-only, under /mnt/skills/public/. Administrator only: a publication changes the skill set every "
        "tenant is prompted with, and it is the trust decision that lets the package's scripts run in their sandboxes. "
        "The copied bytes are the publisher's copy at the time of the call, not a live reference."
    ),
)
async def publish_custom_skill(
    skill_name: str,
    body: SkillPublishRequest,
    request: Request,
    config: AppConfig = Depends(get_config),
) -> SkillPublishResponse:
    await require_admin_user(request, detail=_ADMIN_REQUIRED_DETAIL)
    try:
        skill_name = skill_name.replace("\r\n", "").replace("\n", "")
        SkillStorage.validate_skill_name(skill_name)

        def _prepare_publish() -> tuple[SkillStorage, Path, bool]:
            # Worker thread: storage construction, the existence probes and the
            # static scan (which walks and parses every member) are blocking
            # filesystem IO. Only the publisher's own custom tree is accepted as
            # a source, so this cannot publish another user's package.
            storage = _get_user_skill_storage(config)
            source_dir = storage.get_custom_skill_dir(skill_name)
            if not (source_dir / SKILL_MD_FILE).is_file():
                raise FileNotFoundError(f"Custom skill '{skill_name}' not found. Only your own custom skills can be published.")
            enforce_static_scan(source_dir, skill_name=skill_name, app_config=config)
            return storage, source_dir, skill_publishing.managed_skill_exists(skill_name)

        try:
            storage, source_dir, replaced = await asyncio.to_thread(_prepare_publish)
        except StaticScanBlockedError as e:
            raise HTTPException(status_code=400, detail=_static_scan_http_detail(e)) from e
        except StaticScannerError as e:
            raise HTTPException(status_code=400, detail=f"Static security scan failed for skill '{skill_name}': {e}") from e

        admin_id = get_effective_user_id()
        builtin_root = storage.get_skills_root_path() / SkillCategory.PUBLIC.value

        async def _persist_publish() -> dict:
            def _copy_snapshot() -> dict:
                # The copy takes the owner's mutation lock so the bytes captured
                # are the bytes the scan judged, and the public projection lock
                # so the sandbox view is rebuilt before the lock is released.
                from deerflow.skills.projection import skill_projection_mutation

                with custom_skill_mutation(storage), skill_projection_mutation(storage, "public"):
                    return skill_publishing.publish_skill(
                        source_dir,
                        name=skill_name,
                        published_by=admin_id,
                        builtin_root=builtin_root,
                        overwrite=body.overwrite,
                    )

            record = await asyncio.to_thread(_copy_snapshot)
            # A publication changes every user's public set, so the prompt cache
            # of every user must be dropped, not just the publisher's.
            await asyncio.to_thread(clear_skills_system_prompt_cache)
            await _publish_skills_cache_reset(None)
            return record

        record = await await_drained(_drain_skill_mutation("publish", _persist_publish))
        logger.info("Skill %r published to the team set by %s", skill_name, admin_id)
        return SkillPublishResponse(
            success=True,
            skill_name=skill_name,
            published_by=record.get("published_by"),
            published_at=record.get("published_at"),
            overwritten=replaced,
        )
    except HTTPException:
        raise
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except skill_publishing.SkillNameConflictError as e:
        raise HTTPException(status_code=409, detail=str(e)) from e
    except SkillAlreadyExistsError as e:
        raise HTTPException(status_code=409, detail=str(e)) from e
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except Exception as e:
        logger.error("Failed to publish skill %s: %s", skill_name, e, exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to publish skill: {str(e)}") from e


@router.delete(
    "/skills/{skill_name}/publish",
    summary="Unpublish Skill",
    description=(
        "Withdraw a team-shared skill. Users stop seeing it in their public set and the sandbox projection drops it on "
        "the next rebuild; the publisher's own custom copy, any other user's custom copy of the same name, and a "
        "release-bundled skill are never touched. Administrator only."
    ),
)
async def unpublish_skill(skill_name: str, request: Request, config: AppConfig = Depends(get_config)) -> dict[str, bool]:
    await require_admin_user(request, detail=_ADMIN_REQUIRED_DETAIL)
    try:
        skill_name = skill_name.replace("\r\n", "").replace("\n", "")
        SkillStorage.validate_skill_name(skill_name)

        async def _persist_unpublish() -> None:
            def _remove() -> None:
                from deerflow.skills.projection import skill_projection_mutation

                storage = _get_user_skill_storage(config)
                with skill_projection_mutation(storage, "public"):
                    skill_publishing.unpublish_skill(skill_name)

            await asyncio.to_thread(_remove)
            await asyncio.to_thread(clear_skills_system_prompt_cache)
            await _publish_skills_cache_reset(None)

        await await_drained(_drain_skill_mutation("unpublish", _persist_unpublish))
        logger.info("Skill %r withdrawn from the team set", skill_name)
        return {"success": True}
    except skill_publishing.SkillNotPublishedError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except Exception as e:
        logger.error("Failed to unpublish skill %s: %s", skill_name, e, exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to unpublish skill: {str(e)}") from e


def _require_submission_id(submission_id: str) -> str:
    """Reject an id that is not one this service minted.

    Ids are directory names under the queue root, so a crafted value would be a
    path traversal rather than a lookup. Answering 404 keeps a malformed id
    indistinguishable from an unknown one.
    """
    if not re.fullmatch(r"[0-9a-f]{32}", submission_id):
        raise HTTPException(status_code=404, detail=f"Skill submission '{submission_id}' not found.")
    return submission_id


async def _review_submitted_snapshot(package_dir: Path) -> dict[str, Any]:
    """Run the deterministic package review on a stored submission snapshot."""

    def _analyse() -> dict[str, Any]:
        from deerflow.skills.review import LocalDirectoryReader, analyze_skill_package

        return analyze_skill_package(LocalDirectoryReader(package_dir).read())

    return await asyncio.to_thread(_analyse)


async def _approve_submission(
    submission_id: str,
    *,
    overwrite: bool,
    note: str | None,
    reviewer_id: str,
    config: AppConfig,
) -> SkillSubmissionResponse:
    """Publish an approved snapshot into the team set.

    Shared by the review endpoint and by an administrator's own submission,
    which skips the queue because the administrator is the reviewer. Everything
    that makes approval safe lives here: the snapshot digest is re-checked
    against the reviewed bytes, a submission that was never scanned or that
    still carries a blocker is refused, and the decision is written only after
    the package is live.
    """
    record = await asyncio.to_thread(skill_submissions.read_submission, submission_id)
    if record.get("status") != skill_submissions.PENDING:
        raise HTTPException(status_code=409, detail=f"Submission '{submission_id}' is already {record.get('status')}.")
    review = record.get("review") if isinstance(record.get("review"), dict) else None
    if review is None:
        raise HTTPException(status_code=409, detail="This submission has not been scanned yet; it cannot be approved.")
    if int(review.get("blockers") or 0) > 0:
        raise HTTPException(status_code=409, detail="This submission has blocking findings and cannot be approved.")
    skill_name = str(record.get("skill_name") or "")
    submitted_by = record.get("submitted_by")

    def _publish() -> dict[str, Any]:
        from deerflow.skills.projection import skill_projection_mutation

        storage = _get_user_skill_storage(config)
        # Re-reading the digest here is the check-then-use guard: the reviewer
        # decided on these bytes, and only these bytes may be published.
        package_dir = skill_submissions.verify_snapshot(record)
        builtin_root = storage.get_skills_root_path() / SkillCategory.PUBLIC.value
        with skill_projection_mutation(storage, "public"):
            return skill_publishing.publish_skill(
                package_dir,
                name=skill_name,
                published_by=reviewer_id,
                source_user_id=str(submitted_by) if submitted_by else None,
                builtin_root=builtin_root,
                overwrite=overwrite,
                scan_summary=review,
            )

    try:
        await asyncio.to_thread(_publish)
    except skill_submissions.SubmissionSnapshotError as e:
        raise HTTPException(status_code=409, detail=str(e)) from e
    except skill_publishing.SkillNameConflictError as e:
        raise HTTPException(status_code=409, detail=str(e)) from e
    except SkillAlreadyExistsError as e:
        raise HTTPException(status_code=409, detail=str(e)) from e
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e

    try:
        resolved = await asyncio.to_thread(
            skill_submissions.mark_resolved,
            submission_id,
            skill_submissions.APPROVED,
            reviewer=reviewer_id,
            note=note,
        )
    except (skill_submissions.SubmissionConflictError, skill_submissions.SubmissionNotFoundError):
        # The package is already live; losing the bookkeeping must not report a
        # failure that would make the reviewer try again and hit a 409.
        logger.warning("Published approved submission %s but could not record the decision", submission_id, exc_info=True)
        resolved = dict(record, status=skill_submissions.APPROVED)

    await asyncio.to_thread(clear_skills_system_prompt_cache)
    await _publish_skills_cache_reset(None)
    logger.info("Skill %r published to the team set from submission %s approved by %s", skill_name, submission_id, reviewer_id)
    return _submission_to_response(resolved)


@router.post(
    "/skills/{skill_name}/submissions",
    response_model=SkillSubmissionResponse,
    status_code=202,
    summary="Submit Skill For Team Review",
    description=(
        "Snapshot one of the caller's own custom skills into the review queue. An administrator approves it into the "
        "team-shared set or rejects it with a reason. Submitting does not reserve the skill name, and does not change "
        "what any user sees. An administrator's own submission is published immediately: the administrator is the "
        "reviewer, so only the queue is skipped, never the static scan."
    ),
)
async def submit_skill_for_review(
    skill_name: str,
    request: Request,
    body: SkillSubmitRequest | None = None,
    config: AppConfig = Depends(get_config),
) -> SkillSubmissionResponse:
    await get_current_user_from_request(request)
    caller_id = get_effective_user_id()
    try:
        skill_name = skill_name.replace("\r\n", "").replace("\n", "")
        SkillStorage.validate_skill_name(skill_name)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e

    def _snapshot() -> dict[str, Any]:
        # Worker thread: storage construction, the existence probe and the
        # copy are blocking filesystem work. The submitter's mutation lock
        # keeps the copy away from a concurrent edit of the same skill, so
        # the snapshot is one coherent revision rather than a torn tree.
        storage = _get_user_skill_storage(config)
        source_dir = storage.get_custom_skill_dir(skill_name)
        if not (source_dir / SKILL_MD_FILE).is_file():
            raise FileNotFoundError(f"Custom skill '{skill_name}' not found. Only your own custom skills can be submitted.")
        with custom_skill_mutation(storage):
            return skill_submissions.create_submission(
                source_dir,
                skill_name=skill_name,
                submitted_by=caller_id,
                note=body.note if body else None,
            )

    try:
        record = await asyncio.to_thread(_snapshot)
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except skill_submissions.SubmissionConflictError as e:
        raise HTTPException(status_code=409, detail=str(e)) from e
    except skill_submissions.SubmissionLimitError as e:
        raise HTTPException(status_code=429, detail=str(e)) from e
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e

    # The scan runs on the stored copy, outside the queue lock: it is the slow
    # part, and a torn or edited source tree is exactly what it must not see.
    try:
        report = await _review_submitted_snapshot(skill_submissions.snapshot_dir(record))
    except Exception as e:
        await asyncio.to_thread(skill_submissions.delete_submission, str(record["id"]))
        logger.error("Failed to scan skill submission %s: %s", record.get("id"), e, exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to scan the submitted skill: {e}") from e

    summary = skill_submissions.summarize_review(report) or {}
    if int(summary.get("blockers") or 0) > 0:
        # A blocker is a hard stop, not a review hint: the payload would run in
        # every user's sandbox if it shipped, so it never enters the queue.
        await asyncio.to_thread(skill_submissions.delete_submission, str(record["id"]))
        raise HTTPException(
            status_code=400,
            detail={
                "message": f"Skill '{skill_name}' has blocking findings and was not submitted.",
                "skill_name": skill_name,
                "findings": _review_findings_for_http(summary),
            },
        )

    record = await asyncio.to_thread(skill_submissions.record_review, str(record["id"]), report)

    if await is_admin_user(request):
        return await _approve_submission(
            str(record["id"]),
            overwrite=False,
            note=body.note if body else None,
            reviewer_id=caller_id,
            config=config,
        )
    return _submission_to_response(record)


@router.get(
    "/skills/submissions",
    response_model=SkillSubmissionListResponse,
    summary="List Skill Submissions",
    description=("List skill submissions newest first. An administrator sees every submission in the queue; any other caller sees only their own. Filter with ``status=pending|approved|rejected``."),
)
async def list_skill_submissions(
    request: Request,
    status: Literal["pending", "approved", "rejected"] | None = Query(None, description="Only return submissions in this state"),
) -> SkillSubmissionListResponse:
    await get_current_user_from_request(request)
    viewer_is_admin = await is_admin_user(request)
    records = await asyncio.to_thread(
        skill_submissions.list_submissions,
        user_id=None if viewer_is_admin else get_effective_user_id(),
        status=status,
    )
    return SkillSubmissionListResponse(submissions=[_submission_to_response(record) for record in records])


@router.post(
    "/skills/submissions/{submission_id}/approve",
    response_model=SkillSubmissionResponse,
    summary="Approve Skill Submission",
    description=("Publish the submitted snapshot into the team-shared set. The snapshot's digest must still match the bytes that were scanned, and a submission carrying a blocking finding can never be approved. Administrator only."),
)
async def approve_skill_submission(
    submission_id: str,
    request: Request,
    body: SkillSubmissionApproveRequest | None = None,
    config: AppConfig = Depends(get_config),
) -> SkillSubmissionResponse:
    await require_admin_user(request, detail=_ADMIN_REQUIRED_DETAIL)
    _require_submission_id(submission_id)
    try:
        return await _approve_submission(
            submission_id,
            overwrite=bool(body.overwrite) if body else False,
            note=body.note if body else None,
            reviewer_id=get_effective_user_id(),
            config=config,
        )
    except skill_submissions.SubmissionNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except (skill_submissions.SubmissionConflictError, skill_submissions.SubmissionSnapshotError) as e:
        raise HTTPException(status_code=409, detail=str(e)) from e


@router.post(
    "/skills/submissions/{submission_id}/reject",
    response_model=SkillSubmissionResponse,
    summary="Reject Skill Submission",
    description="Refuse a pending submission and record the reason the submitter will see. The snapshot is deleted. Administrator only.",
)
async def reject_skill_submission(
    submission_id: str,
    body: SkillSubmissionRejectRequest,
    request: Request,
) -> SkillSubmissionResponse:
    await require_admin_user(request, detail=_ADMIN_REQUIRED_DETAIL)
    _require_submission_id(submission_id)
    reason = body.reason.strip()
    if not reason:
        raise HTTPException(status_code=400, detail="A rejection reason is required.")
    reviewer_id = get_effective_user_id()
    try:
        resolved = await asyncio.to_thread(
            skill_submissions.mark_resolved,
            submission_id,
            skill_submissions.REJECTED,
            reviewer=reviewer_id,
            note=reason,
        )
    except skill_submissions.SubmissionNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except skill_submissions.SubmissionConflictError as e:
        raise HTTPException(status_code=409, detail=str(e)) from e
    logger.info("Skill submission %s rejected by %s", submission_id, reviewer_id)
    return _submission_to_response(resolved)


@router.delete(
    "/skills/submissions/{submission_id}",
    summary="Withdraw Or Dismiss Skill Submission",
    description=("Delete a submission and its snapshot. A submitter withdraws their own pending submission or dismisses their own rejection; an administrator may clear any entry. Another user's submission is reported as 404."),
)
async def delete_skill_submission(submission_id: str, request: Request) -> dict[str, bool]:
    await get_current_user_from_request(request)
    _require_submission_id(submission_id)
    caller_id = get_effective_user_id()
    try:
        record = await asyncio.to_thread(skill_submissions.read_submission, submission_id)
        if record.get("submitted_by") != caller_id and not await is_admin_user(request):
            # Same answer as a missing id: the caller's own submissions are the
            # only ones whose existence this route confirms.
            raise skill_submissions.SubmissionNotFoundError(submission_id)
        await asyncio.to_thread(skill_submissions.delete_submission, submission_id)
    except skill_submissions.SubmissionNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    return {"success": True}


@router.get("/skills/custom/{skill_name}/history", response_model=CustomSkillHistoryResponse, summary="Get Custom Skill History")
async def get_custom_skill_history(skill_name: str, request: Request, config: AppConfig = Depends(get_config)) -> CustomSkillHistoryResponse:
    await require_admin_user(request, detail=_ADMIN_REQUIRED_DETAIL)
    try:
        skill_name = skill_name.replace("\r\n", "").replace("\n", "")
        # A malformed name is a client error (400, as delete and rollback
        # answer). Validate it here rather than with a handler-wide
        # ``except ValueError``: a corrupt history file raises
        # ``json.JSONDecodeError`` or ``UnicodeDecodeError``, both ValueErrors,
        # and must stay a 500.
        try:
            SkillStorage.validate_skill_name(skill_name)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))

        def _read_history() -> list[dict] | None:
            # Worker thread: storage construction, the existence probes, and the
            # history-file read are blocking filesystem IO that must stay off the
            # event loop. None signals 404 to the caller.
            storage = _get_user_skill_storage(config)
            if not storage.custom_skill_exists(skill_name) and not storage.get_skill_history_file(skill_name).exists():
                return None
            return storage.read_history(skill_name)

        history = await asyncio.to_thread(_read_history)
        if history is None:
            raise HTTPException(status_code=404, detail=f"Custom skill '{skill_name}' not found")
        return CustomSkillHistoryResponse(history=history)
    except HTTPException:
        raise
    except Exception as e:
        logger.error("Failed to read history for %s: %s", skill_name, e, exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to read history: {str(e)}")


@router.post("/skills/custom/{skill_name}/rollback", response_model=CustomSkillContentResponse, summary="Rollback Custom Skill")
async def rollback_custom_skill(skill_name: str, body: SkillRollbackRequest, request: Request, config: AppConfig = Depends(get_config)) -> CustomSkillContentResponse:
    await require_admin_user(request, detail=_ADMIN_REQUIRED_DETAIL)
    try:

        def _read_rollback_history() -> tuple[SkillStorage, list[dict] | None]:
            # Worker thread: storage construction, the existence probes, and the
            # history-file read are blocking filesystem IO that must stay off the
            # event loop — the same rule get_custom_skill_history applies above.
            storage = _get_user_skill_storage(config)
            if not storage.custom_skill_exists(skill_name) and not storage.get_skill_history_file(skill_name).exists():
                return storage, None
            return storage, storage.read_history(skill_name)

        storage, history = await asyncio.to_thread(_read_rollback_history)
        if history is None:
            raise HTTPException(status_code=404, detail=f"Custom skill '{skill_name}' not found")
        if not history:
            raise HTTPException(status_code=400, detail=f"Custom skill '{skill_name}' has no history")
        record = history[body.history_index]
        target_content = record.get("prev_content")
        if target_content is None:
            raise HTTPException(status_code=400, detail="Selected history entry has no previous content to roll back to")
        await asyncio.to_thread(storage.validate_skill_markdown_content, skill_name, target_content)
        static_findings = await _scan_static_skill_markdown_or_raise(skill_name, target_content, app_config=config)
        scan = await scan_skill_content(target_content, executable=False, location=f"{skill_name}/{SKILL_MD_FILE}", app_config=config, static_findings=static_findings)
        from deerflow.skills.mutations.guard import read_optional_text

        def _read_current_content() -> str | None:
            # Called off-loop, inside the mutation critical section for writes.
            # Preserve managed-owner readiness and projection-lock admission.
            return read_optional_text(storage, storage.get_custom_skill_file(skill_name))

        if scan.decision == "block":
            # The blocked path overwrites nothing, so the entry is purely
            # informational and an early read is safe here.
            blocked_entry = {
                "action": "rollback",
                "author": "human",
                "thread_id": None,
                "file_path": SKILL_MD_FILE,
                "prev_content": await asyncio.to_thread(_read_current_content),
                "new_content": target_content,
                "rollback_from_ts": record.get("ts"),
                "scanner": {"decision": scan.decision, "reason": scan.reason, "static_findings": static_findings},
            }
            await asyncio.to_thread(storage.append_history, skill_name, blocked_entry)
            raise HTTPException(status_code=400, detail=f"Rollback blocked by security scanner: {scan.reason}")

        async def _persist_rollback() -> None:
            def _restore_and_record() -> None:
                # The restore write and its history entry must settle together, and
                # the prompt cache must reflect the restored content, before a
                # cancelled caller unwinds. The read → write → append sequence runs
                # under the owning user's mutation lock (same contract as the edit
                # path): the recorded prev_content must be what this rollback
                # actually overwrites, which requires that no concurrent mutation
                # can land between the predecessor read and the write.
                with custom_skill_mutation(storage):
                    current_content = _read_current_content()
                    storage.write_custom_skill(skill_name, SKILL_MD_FILE, target_content)
                    storage.append_history(
                        skill_name,
                        {
                            "action": "rollback",
                            "author": "human",
                            "thread_id": None,
                            "file_path": SKILL_MD_FILE,
                            "prev_content": current_content,
                            "new_content": target_content,
                            "rollback_from_ts": record.get("ts"),
                            "scanner": {"decision": scan.decision, "reason": scan.reason, "static_findings": static_findings},
                        },
                    )

            await asyncio.to_thread(_restore_and_record)
            user_id = get_effective_user_id()
            await refresh_user_skills_system_prompt_cache_async(user_id)
            await _publish_skills_cache_reset(user_id)

        await await_drained(_drain_skill_mutation("rollback", _persist_rollback))
        return await _read_custom_skill_response(skill_name, config)
    except HTTPException:
        raise
    except IndexError:
        raise HTTPException(status_code=400, detail="history_index is out of range")
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except (json.JSONDecodeError, UnicodeDecodeError) as e:
        # A corrupt (malformed JSON or non-UTF-8) history file is a server
        # fault, not a bad request; both are ValueErrors, so they must be
        # caught before the 400 mapping below.
        logger.error("Failed to roll back custom skill %s: %s", skill_name, e, exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to roll back custom skill: {str(e)}")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error("Failed to roll back custom skill %s: %s", skill_name, e, exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to roll back custom skill: {str(e)}")


@router.get(
    "/skills/{skill_name}",
    response_model=SkillResponse,
    summary="Get Skill Details",
    description=("Retrieve detailed information about a specific skill by its name. When authorization is enabled, a skill hidden from the caller's role returns 404, indistinguishable from a missing skill."),
)
async def get_skill(skill_name: str, request: Request, config: AppConfig = Depends(get_config)) -> SkillResponse:
    try:
        skill_name = skill_name.replace("\r\n", "").replace("\n", "")
        skills = await asyncio.to_thread(_load_user_skills, config)
        skill = next((s for s in skills if s.name == skill_name), None)

        if skill is None:
            raise HTTPException(status_code=404, detail=f"Skill '{skill_name}' not found")

        # Visibility filter: a skill the caller's role may not see is
        # indistinguishable from a nonexistent one. Unlike ``get_model``
        # (which enforces ``model:use`` and 403s on an execution decision),
        # this layer is listing visibility only — 404 keeps the detail
        # surface from becoming an existence oracle the filtered list closed.
        visible_skills = await _filter_visible_skills(request, config, [skill])
        if not visible_skills:
            raise HTTPException(status_code=404, detail=f"Skill '{skill_name}' not found")

        return _skill_to_response(visible_skills[0])
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Failed to get skill {skill_name}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to get skill.") from e


def _write_extensions_skill_state(
    storage: SkillStorage,
    skill_name: str,
    enabled: bool,
    *,
    rebuild_public_projection: bool,
) -> None:
    """Read-modify-write a skill's enabled state in the shared extensions_config.json.

    Blocking filesystem IO: always call this via ``asyncio.to_thread``. It takes
    the same-name mutation fence before the public projection, process-local,
    and cross-process extensions config locks. The projection lock keeps the
    enabled-only view synchronized across workers; the latter two prevent this
    router and the MCP router from interleaving writes to the shared file. All
    locks are held by the worker, so request cancellation cannot release them
    while the write or projection rebuild is still running.
    """
    from contextlib import nullcontext

    from deerflow.skills.projection import skill_projection_mutation
    from deerflow.skills.storage.local_skill_storage import LocalSkillStorage

    removal_names = (skill_name,) if not enabled else ()
    projection_update = skill_projection_mutation(storage, "public", remove_names=removal_names) if rebuild_public_projection and isinstance(storage, LocalSkillStorage) else nullcontext()
    config_path = ExtensionsConfig.resolve_config_path()
    if config_path is None:
        config_path = ExtensionsConfig.default_config_path()
        logger.info(f"No existing extensions config found. Creating new config at: {config_path}")

    from deerflow.skills.mutations.guard import managed_global_state_write

    with managed_global_state_write(storage, skill_name), projection_update:
        with extensions_config_write_lock, extensions_config_file_lock(config_path):
            # The projection lock is cross-process, but the singleton cache is
            # not. Existing files are therefore re-read under the lock, raw, so
            # $VAR placeholders are not persisted as resolved secrets. A new
            # file starts from the cached skill states only: the cached model
            # holds resolved values and must never be serialized.
            if config_path.exists():
                raw_config = read_raw_extensions_config(config_path)
            else:
                raw_config = {"skills": {name: {"enabled": state.enabled} for name, state in get_extensions_config().skills.items()}}
            set_raw_skill_enabled(raw_config, skill_name, enabled)

            validate_raw_extensions_config(raw_config)
            atomic_write_extensions_config(config_path, raw_config)

            logger.info(f"Skills configuration updated and saved to: {config_path}")
            reload_extensions_config()


@router.put(
    "/skills/{skill_name}",
    response_model=SkillResponse,
    summary="Update Skill",
    description=(
        "Update a skill's enabled status. Toggling a custom, legacy or integration skill writes per-user state and is open to every "
        "authenticated user; toggling a public skill rewrites the shared extensions_config.json that every user's prompt is built from "
        "and requires an administrator."
    ),
)
async def update_skill(skill_name: str, body: SkillUpdateRequest, request: Request, config: AppConfig = Depends(get_config)) -> SkillResponse:
    # Per-user state (custom / legacy / integration) belongs to the caller: the
    # storage is built from ``get_effective_user_id()``, so a toggle can only
    # reach the caller's own ``_skill_states.json``. PUBLIC state lives in the
    # shared extensions_config.json and changes every tenant's injected skill
    # set, so it stays admin-only -- as does the non-user-scoped storage
    # fallback below, which writes that same shared file for a non-public skill.
    await get_current_user_from_request(request)
    try:
        skill_name = skill_name.replace("\r\n", "").replace("\n", "")

        def _load_storage_and_skills() -> tuple[SkillStorage, list[Skill]]:
            # Worker thread: storage construction and skill enumeration both walk
            # the filesystem.
            storage = _get_user_skill_storage(config)
            return storage, storage.load_skills(enabled_only=False)

        storage, skills = await asyncio.to_thread(_load_storage_and_skills)
        skill = next((s for s in skills if s.name == skill_name), None)

        if skill is None:
            raise HTTPException(status_code=404, detail=f"Skill '{skill_name}' not found")

        from deerflow.skills.storage.user_scoped_skill_storage import UserScopedSkillStorage

        # Mirrors the persist branch below: only the per-user branch is
        # caller-owned, so only that branch skips the admin gate. A custom skill
        # that shadows a same-named public one resolves to CUSTOM here, which is
        # correct -- the toggle then controls the caller's own copy.
        if (skill.category == SkillCategory.PUBLIC or not isinstance(storage, UserScopedSkillStorage)) and not await is_admin_user(request):
            raise HTTPException(status_code=403, detail=_ADMIN_REQUIRED_DETAIL)

        async def _persist_state() -> None:
            # PUBLIC skills → global extensions_config.json (shared state).
            # CUSTOM / LEGACY skills → per-user _skill_states.json (isolated state)
            # so that two users with same-named custom skills can toggle independently.
            if skill.category == SkillCategory.PUBLIC:
                await asyncio.to_thread(
                    _write_extensions_skill_state,
                    storage,
                    skill_name,
                    body.enabled,
                    rebuild_public_projection=True,
                )
            else:
                # CUSTOM / LEGACY: write per-user state
                if isinstance(storage, UserScopedSkillStorage):
                    await asyncio.to_thread(storage.set_skill_enabled_state, skill_name, body.enabled)
                else:
                    # Fallback for non-user-scoped storage (unlikely in practice):
                    # same shared-file RMW as the PUBLIC branch, without a public
                    # projection rebuild for this non-public skill.
                    await asyncio.to_thread(
                        _write_extensions_skill_state,
                        storage,
                        skill_name,
                        body.enabled,
                        rebuild_public_projection=False,
                    )

            # PUBLIC skill enabled state lives in the global extensions_config.json
            # and affects every user, so the prompt cache for ALL users must be
            # invalidated. CUSTOM/LEGACY drops only the caller's cache, including the
            # non-user-scoped fallback above, where other users' entries may stay stale.
            # The state write, its cache invalidation and the shared reset marker
            # (same scope: global for PUBLIC, the caller for CUSTOM/LEGACY) settle
            # as one drained unit: a cancelled caller must not leave this or a
            # peer process serving the previous enablement.
            if skill.category == SkillCategory.PUBLIC:
                # clear_skills_system_prompt_cache is sync; run it in a worker
                # thread to avoid blocking the event loop. The lock inside it is
                # cheap, but the async drop also keeps the test mock surface
                # consistent (tests patch the async variant).
                await asyncio.to_thread(clear_skills_system_prompt_cache)
                await _publish_skills_cache_reset(None)
            else:
                user_id = get_effective_user_id()
                await refresh_user_skills_system_prompt_cache_async(user_id)
                await _publish_skills_cache_reset(user_id)

        await await_drained(_drain_skill_mutation("state update", _persist_state))

        skills = await asyncio.to_thread(_load_user_skills, config)
        updated_skill = next((s for s in skills if s.name == skill_name), None)

        if updated_skill is None:
            raise HTTPException(status_code=500, detail=f"Failed to reload skill '{skill_name}' after update")

        logger.info(f"Skill '{skill_name}' enabled status updated to {body.enabled}")
        return _skill_to_response(updated_skill)

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Failed to update skill {skill_name}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to update skill: {str(e)}")
