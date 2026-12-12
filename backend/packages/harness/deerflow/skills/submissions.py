"""Review queue for custom skills a user asks to share with the whole team.

A submission is a *snapshot* of the submitter's own custom skill, copied into
``{base_dir}/skills/submissions/<id>/<name>/`` under a record in
``submission.json``. An administrator either approves it -- the snapshot is
published into the managed root through ``deerflow.skills.publishing`` -- or
rejects it with a reason the submitter can read.

Two properties matter and everything here exists to keep them:

**The snapshot is immutable in effect.** The digest of the copied tree is
recorded at submission time and re-checked at approval. The submitter can keep
editing their own custom copy, and can even rewrite whatever is on disk, but
approval refuses a snapshot whose bytes moved: otherwise a reviewer would
approve content A while users receive content B (check-then-use).

**The queue is bounded.** Each user may hold a small number of pending
submissions and start a bounded number per day. Without that, the review queue
is a free way to make an administrator read arbitrary payloads. A pending
submission does *not* reserve the skill name: reserving names would let the
first requester squat a name every later submission needs.
"""

from __future__ import annotations

import json
import logging
import os
import shutil
import tempfile
import threading
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from deerflow.skills.publishing import tree_digest
from deerflow.skills.types import SKILL_MD_FILE

try:
    import fcntl
except ImportError:  # pragma: no cover - Windows
    fcntl = None  # type: ignore[assignment]
    import msvcrt

logger = logging.getLogger(__name__)

SUBMISSION_SCHEMA_VERSION = 1
RECORD_FILENAME = "submission.json"
QUEUE_LOCK_FILENAME = ".queue.lock"

PENDING = "pending"
APPROVED = "approved"
REJECTED = "rejected"
RESOLVED_STATUSES = frozenset({APPROVED, REJECTED})

# Abuse bounds. Both are small on purpose: a legitimate request is rare, and a
# reviewer reads every accepted entry by hand.
MAX_PENDING_PER_USER = 5
MAX_SUBMISSIONS_PER_DAY = 10

# Resolved records are kept so the submitter can read the reason (or its
# approval) but their snapshots are dropped as soon as the decision is made.
RESOLVED_RECORD_RETENTION_DAYS = 30

_MAX_RECORDED_FINDINGS = 40


class SubmissionNotFoundError(FileNotFoundError):
    """No submission with this id is visible to the caller."""

    def __init__(self, submission_id: str) -> None:
        super().__init__(f"Skill submission '{submission_id}' not found.")
        self.submission_id = submission_id


class SubmissionLimitError(Exception):
    """The caller already holds too many pending or too many daily submissions."""


class SubmissionConflictError(Exception):
    """The submission cannot be created or resolved in its current state."""


class SubmissionSnapshotError(Exception):
    """The stored snapshot no longer matches the bytes that were reviewed."""


def submissions_root() -> Path:
    from deerflow.config.paths import get_paths

    return get_paths().skill_submissions_dir()


def submission_dir(submission_id: str, *, root: Path | None = None) -> Path:
    return (root or submissions_root()) / submission_id


def record_file(submission_id: str, *, root: Path | None = None) -> Path:
    return submission_dir(submission_id, root=root) / RECORD_FILENAME


_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


@contextmanager
def queue_lock(*, root: Path | None = None) -> Iterator[None]:
    """Serialize queue mutations: admit a submission, resolve one, delete one.

    The admission decision reads every existing record to count the caller's
    pending and daily submissions, so two concurrent submissions would both
    pass the same limit check and the queue would sit one over its bound. The
    lock is held across the copy as well: a submission that is counted but not
    yet on disk is invisible to the next count.

    Blocking: take it in a worker thread. It is a queue-wide lock, not a
    per-user one, because the counts it protects are queue-wide.
    """
    queue_root = root or submissions_root()
    scope = str(queue_root)
    with _locks_guard:
        process_lock = _locks.setdefault(scope, threading.Lock())
    with process_lock:
        queue_root.mkdir(parents=True, exist_ok=True)
        with (queue_root / QUEUE_LOCK_FILENAME).open("a", encoding="utf-8") as lock_file:
            if fcntl is not None:
                fcntl.flock(lock_file, fcntl.LOCK_EX)
            else:  # pragma: no cover - Windows
                lock_file.seek(0)
                msvcrt.locking(lock_file.fileno(), msvcrt.LK_LOCK, 1)
            try:
                yield
            finally:
                if fcntl is not None:
                    fcntl.flock(lock_file, fcntl.LOCK_UN)
                else:  # pragma: no cover - Windows
                    lock_file.seek(0)
                    msvcrt.locking(lock_file.fileno(), msvcrt.LK_UNLCK, 1)


def _read_record(path: Path) -> dict[str, Any] | None:
    try:
        with path.open(encoding="utf-8") as handle:
            record = json.load(handle)
    except FileNotFoundError:
        return None
    except (OSError, json.JSONDecodeError, UnicodeDecodeError) as exc:
        logger.warning("Failed to read skill submission record %s: %s", path, exc)
        return None
    return record if isinstance(record, dict) else None


def _write_record(record: dict[str, Any], *, root: Path | None = None) -> None:
    path = record_file(str(record["id"]), root=root)
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(record, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=".submission-", suffix=".json.tmp")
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


def read_submission(submission_id: str, *, root: Path | None = None) -> dict[str, Any]:
    record = _read_record(record_file(submission_id, root=root))
    if record is None or record.get("id") != submission_id:
        raise SubmissionNotFoundError(submission_id)
    return record


def snapshot_dir(record: dict[str, Any], *, root: Path | None = None) -> Path:
    """The stored package of a submission.

    The directory is named after the skill, not a fixed ``package``, so a
    reviewer browsing the queue sees what the package is and the review report
    labels it by name instead of "package".
    """
    return submission_dir(str(record["id"]), root=root) / str(record["package_dirname"])


def list_submissions(
    *,
    root: Path | None = None,
    user_id: str | None = None,
    status: str | None = None,
) -> list[dict[str, Any]]:
    """Return submissions newest first, optionally filtered by owner and status."""
    queue_root = root or submissions_root()
    if not queue_root.is_dir():
        return []
    records: list[dict[str, Any]] = []
    for entry in sorted(queue_root.iterdir()):
        if not entry.is_dir() or entry.name.startswith("."):
            continue
        record = _read_record(entry / RECORD_FILENAME)
        if record is None or str(record.get("id")) != entry.name:
            continue
        if user_id is not None and record.get("submitted_by") != user_id:
            continue
        if status is not None and record.get("status") != status:
            continue
        records.append(record)
    records.sort(key=lambda item: str(item.get("submitted_at") or ""), reverse=True)
    return records


def _parse_timestamp(value: Any) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return None
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)


def _pending_for(records: list[dict[str, Any]], user_id: str) -> list[dict[str, Any]]:
    return [item for item in records if item.get("submitted_by") == user_id and item.get("status") == PENDING]


def _submitted_since(records: list[dict[str, Any]], user_id: str, *, since: datetime) -> list[dict[str, Any]]:
    counted: list[dict[str, Any]] = []
    for item in records:
        if item.get("submitted_by") != user_id:
            continue
        submitted_at = _parse_timestamp(item.get("submitted_at"))
        if submitted_at is not None and submitted_at >= since:
            counted.append(item)
    return counted


def _prune_resolved(records: list[dict[str, Any]], *, root: Path, now: datetime) -> None:
    """Drop resolved records past retention that hold no snapshot.

    Approval already removes the snapshot, and rejection keeps it only until
    the submitter dismisses the record; retention bounds the rest. Pending
    submissions are never pruned here -- only their owner or a reviewer ends
    them.
    """
    horizon = now - timedelta(days=RESOLVED_RECORD_RETENTION_DAYS)
    for record in records:
        if record.get("status") not in RESOLVED_STATUSES:
            continue
        resolved_at = _parse_timestamp((record.get("decision") or {}).get("decided_at"))
        if resolved_at is not None and resolved_at > horizon:
            continue
        if snapshot_dir(record, root=root).exists():
            continue
        shutil.rmtree(submission_dir(str(record["id"]), root=root), ignore_errors=True)


def summarize_review(report: dict[str, Any] | None) -> dict[str, Any] | None:
    """Keep a bounded, serialisable slice of a review report for the record.

    ``None`` in, ``None`` out: a record that has not been scanned yet must not
    look like a clean scan. Approval refuses such a record, so the empty window
    between the snapshot copy and the scan can never be approved by mistake.
    """
    if not isinstance(report, dict):
        return None
    summary = report.get("summary") if isinstance(report.get("summary"), dict) else {}
    findings = report.get("findings") if isinstance(report.get("findings"), list) else []
    kept: list[dict[str, Any]] = []
    for finding in findings[:_MAX_RECORDED_FINDINGS]:
        if not isinstance(finding, dict):
            continue
        kept.append(
            {
                "rule_id": finding.get("rule_id"),
                "severity": finding.get("severity"),
                "path": finding.get("path"),
                "line": finding.get("line"),
                "message": finding.get("message"),
                "remediation": finding.get("remediation"),
            }
        )
    return {
        "blockers": int(summary.get("blockers") or 0),
        "errors": int(summary.get("errors") or 0),
        "warnings": int(summary.get("warnings") or 0),
        "infos": int(summary.get("infos") or 0),
        "findings": kept,
        "truncated": len(findings) > len(kept),
    }


def create_submission(
    source_dir: Path,
    *,
    skill_name: str,
    submitted_by: str,
    review: dict[str, Any] | None = None,
    note: str | None = None,
    root: Path | None = None,
) -> dict[str, Any]:
    """Snapshot ``source_dir`` into the queue and return the new record.

    Blocking and filesystem-only: the caller scans the snapshot it created and
    the approval path re-reads the same bytes. ``review`` is the report the
    caller already computed over ``source_dir``; a blocker there is the
    caller's business to refuse, not this function's, so the record simply
    carries the outcome to the reviewer.
    """
    if not (source_dir / SKILL_MD_FILE).is_file():
        raise FileNotFoundError(f"Custom skill '{skill_name}' not found.")

    queue_root = root or submissions_root()
    now = datetime.now(UTC)

    with queue_lock(root=queue_root):
        records = list_submissions(root=queue_root)
        _prune_resolved(records, root=queue_root, now=now)

        pending = _pending_for(records, submitted_by)
        duplicate = next((item for item in pending if item.get("skill_name") == skill_name), None)
        if duplicate is not None:
            raise SubmissionConflictError(f"Skill '{skill_name}' already has a pending submission ('{duplicate['id']}'). Withdraw it first or wait for the decision.")
        if len(pending) >= MAX_PENDING_PER_USER:
            raise SubmissionLimitError(f"At most {MAX_PENDING_PER_USER} pending submissions are allowed per user. Wait for a decision or withdraw one.")
        if len(_submitted_since(records, submitted_by, since=now - timedelta(days=1))) >= MAX_SUBMISSIONS_PER_DAY:
            raise SubmissionLimitError(f"At most {MAX_SUBMISSIONS_PER_DAY} submissions per day are allowed per user.")

        submission_id = uuid.uuid4().hex
        entry_dir = submission_dir(submission_id, root=queue_root)
        entry_dir.mkdir(parents=True)
        package_dir = entry_dir / skill_name
        try:
            shutil.copytree(source_dir, package_dir)
        except BaseException:
            shutil.rmtree(entry_dir, ignore_errors=True)
            raise

        record: dict[str, Any] = {
            "schema_version": SUBMISSION_SCHEMA_VERSION,
            "id": submission_id,
            "skill_name": skill_name,
            "package_dirname": skill_name,
            "submitted_by": submitted_by,
            "submitted_at": now.isoformat(),
            "status": PENDING,
            "note": note,
            "source_sha256": tree_digest(package_dir),
            "review": summarize_review(review),
            "decision": None,
        }
        try:
            _write_record(record, root=queue_root)
        except BaseException:
            shutil.rmtree(entry_dir, ignore_errors=True)
            raise
        return record


def record_review(submission_id: str, report: dict[str, Any] | None, *, root: Path | None = None) -> dict[str, Any]:
    """Attach the scan result of the stored snapshot to its record.

    Two-step on purpose: the snapshot is copied first so the scan reads the
    exact bytes that would be published, and the (potentially slow) scan runs
    without holding the queue lock. Approval treats a missing review as
    unfinished, so a record left behind by a crash here cannot be waved
    through.
    """
    queue_root = root or submissions_root()
    with queue_lock(root=queue_root):
        record = read_submission(submission_id, root=queue_root)
        if record.get("status") != PENDING:
            raise SubmissionConflictError(f"Submission '{submission_id}' is already {record.get('status')}.")
        record["review"] = summarize_review(report)
        _write_record(record, root=queue_root)
        return record


def verify_snapshot(record: dict[str, Any], *, root: Path | None = None) -> Path:
    """Return the snapshot directory after proving it matches the reviewed bytes."""
    package = snapshot_dir(record, root=root)
    if not (package / SKILL_MD_FILE).is_file():
        raise SubmissionSnapshotError(f"The submitted snapshot for '{record['skill_name']}' is no longer on disk.")
    actual = tree_digest(package)
    if actual != record.get("source_sha256"):
        raise SubmissionSnapshotError("The submitted snapshot changed after it was reviewed. Ask the submitter to submit it again.")
    return package


def mark_resolved(
    submission_id: str,
    status: str,
    *,
    reviewer: str,
    note: str | None = None,
    root: Path | None = None,
) -> dict[str, Any]:
    """Record the decision and drop the snapshot.

    The snapshot goes in the same step: a decided submission that kept its
    package would let a later approval publish bytes nobody re-reviewed, and
    would keep arbitrary user content on disk after the decision.
    """
    if status not in RESOLVED_STATUSES:
        raise ValueError(f"Unsupported submission status {status!r}")

    queue_root = root or submissions_root()
    with queue_lock(root=queue_root):
        record = read_submission(submission_id, root=queue_root)
        if record.get("status") != PENDING:
            raise SubmissionConflictError(f"Submission '{submission_id}' is already {record.get('status')}; only a pending submission can be resolved.")
        record["status"] = status
        record["decision"] = {
            "reviewer": reviewer,
            "decided_at": datetime.now(UTC).isoformat(),
            "note": note,
            "reason": note if status == REJECTED else None,
        }
        _write_record(record, root=queue_root)
        shutil.rmtree(snapshot_dir(record, root=queue_root), ignore_errors=True)
        return record


def delete_submission(submission_id: str, *, root: Path | None = None) -> dict[str, Any]:
    """Remove a record and whatever it still holds; returns what was deleted.

    The caller decides who may do this: a pending submission belongs to its
    submitter (withdrawing it) and a resolved one is theirs to dismiss, while
    an administrator may clear any entry it can see.
    """
    queue_root = root or submissions_root()
    with queue_lock(root=queue_root):
        record = read_submission(submission_id, root=queue_root)
        try:
            shutil.rmtree(submission_dir(submission_id, root=queue_root))
        except FileNotFoundError:
            pass
        return record


__all__ = [
    "APPROVED",
    "MAX_PENDING_PER_USER",
    "MAX_SUBMISSIONS_PER_DAY",
    "PENDING",
    "REJECTED",
    "RESOLVED_STATUSES",
    "SUBMISSION_SCHEMA_VERSION",
    "SubmissionConflictError",
    "SubmissionLimitError",
    "SubmissionNotFoundError",
    "SubmissionSnapshotError",
    "create_submission",
    "delete_submission",
    "list_submissions",
    "mark_resolved",
    "queue_lock",
    "read_submission",
    "record_file",
    "record_review",
    "snapshot_dir",
    "submissions_root",
    "summarize_review",
    "verify_snapshot",
]
