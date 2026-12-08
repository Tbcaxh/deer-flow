"""Per-account token quota: accounting, admission checks and increase requests.

The allowance lives on the account (``users.quota_tokens``) rather than in
``config.yaml`` because it is per user; the window lives there too
(``users.quota_period``). Usage is never counter-maintained: it is summed from
the ``runs`` table, which already records what each run spent, so the quota can
never drift away from the history an operator sees in the console.

Two windows, chosen per user:

- ``monthly`` — the current UTC calendar month. The boundary is computed at
  read time, so there is no reset job and no missed-reset drift.
- ``total`` — everything the account ever spent.

``quota_tokens IS NULL`` means unlimited. That is also what makes the synthetic
principals (IM channels, the scheduler, ``DEER_FLOW_AUTH_DISABLED``) exempt:
they carry an id that has no ``users`` row, and :func:`enforce_run_quota`
treats "no account row" as "no quota".
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.orm import aliased

from deerflow.persistence.engine import get_session_factory
from deerflow.persistence.quota.model import QuotaRequestRow
from deerflow.persistence.run.model import RunRow
from deerflow.persistence.user.model import UserRow

logger = logging.getLogger(__name__)

PERIOD_MONTHLY = "monthly"
PERIOD_TOTAL = "total"
PERIODS = (PERIOD_MONTHLY, PERIOD_TOTAL)

REQUEST_PENDING = "pending"
REQUEST_APPROVED = "approved"
REQUEST_REJECTED = "rejected"
# A newer ask replaced this one before an operator decided it. Kept rather than
# overwritten so the history still shows what was asked earlier and when.
REQUEST_SUPERSEDED = "superseded"

# Only real chat runs count. Coordination/bookkeeping rows share the table but
# spend no model tokens, and counting them would inflate the bill.
_RUN_KIND = "run"


class QuotaUnavailableError(RuntimeError):
    """The deployment has no SQL database, so usage cannot be accounted.

    Quota enforcement fails open on this signal: refusing every run because the
    accounting store is missing would turn a configuration problem into an
    outage.
    """


@dataclass(frozen=True)
class QuotaStatus:
    """One account's allowance and spend at a point in time."""

    user_id: str
    quota_tokens: int | None
    quota_period: str
    used_tokens: int
    window_start: datetime | None
    resets_at: datetime | None

    @property
    def unlimited(self) -> bool:
        return self.quota_tokens is None

    @property
    def remaining_tokens(self) -> int | None:
        if self.quota_tokens is None:
            return None
        return max(0, self.quota_tokens - self.used_tokens)

    @property
    def exhausted(self) -> bool:
        return self.quota_tokens is not None and self.used_tokens >= self.quota_tokens


def _utc_now() -> datetime:
    return datetime.now(UTC)


def monthly_window(now: datetime) -> tuple[datetime, datetime]:
    """The UTC calendar month containing *now*, as ``[start, next_start)``."""
    start = datetime(now.year, now.month, 1, tzinfo=UTC)
    next_start = datetime(now.year + 1, 1, 1, tzinfo=UTC) if now.month == 12 else datetime(now.year, now.month + 1, 1, tzinfo=UTC)
    return start, next_start


def resolve_window(period: str, now: datetime) -> tuple[datetime | None, datetime | None]:
    """Return ``(lower_bound, resets_at)`` for a period; ``(None, None)`` is all-time."""
    if period == PERIOD_TOTAL:
        return None, None
    return monthly_window(now)


def _session_factory():
    sf = get_session_factory()
    if sf is None:
        raise QuotaUnavailableError("quota accounting requires database.backend to be sqlite or postgres")
    return sf


async def usage_for(user_id: str, period: str, *, now: datetime | None = None) -> tuple[int, datetime | None]:
    """Sum one account's spend in the current window, with the reset instant."""
    now = now or _utc_now()
    lower_bound, resets_at = resolve_window(period, now)
    sf = _session_factory()
    stmt = select(func.coalesce(func.sum(RunRow.total_tokens), 0)).where(RunRow.user_id == user_id, RunRow.operation_kind == _RUN_KIND)
    if lower_bound is not None:
        stmt = stmt.where(RunRow.created_at >= lower_bound)
    async with sf() as session:
        used = await session.scalar(stmt)
    return int(used or 0), resets_at


async def status_for_user(user_id: str, *, now: datetime | None = None) -> QuotaStatus | None:
    """Return the account's quota status, or ``None`` when the account has no row."""
    now = now or _utc_now()
    sf = _session_factory()
    async with sf() as session:
        row = await session.get(UserRow, user_id)
        if row is None:
            return None
        quota_tokens = row.quota_tokens
        period = row.quota_period or PERIOD_MONTHLY
    used, resets_at = await usage_for(user_id, period, now=now)
    return QuotaStatus(
        user_id=user_id,
        quota_tokens=quota_tokens,
        quota_period=period,
        used_tokens=used,
        window_start=resolve_window(period, now)[0],
        resets_at=resets_at,
    )


async def statuses_for_users(user_ids: list[str], *, now: datetime | None = None) -> dict[str, QuotaStatus]:
    """Batch status for the admin table: one users read and one grouped run read.

    Users on different periods get different windows, so the grouped query is
    the union of a bounded sum (monthly accounts) and an unbounded one (total
    accounts) — still a single statement rather than a query per row.
    """
    if not user_ids:
        return {}
    now = now or _utc_now()
    sf = _session_factory()
    async with sf() as session:
        rows = (await session.execute(select(UserRow.id, UserRow.quota_tokens, UserRow.quota_period).where(UserRow.id.in_(user_ids)))).all()

    monthly_ids = [str(r.id) for r in rows if (r.quota_period or PERIOD_MONTHLY) == PERIOD_MONTHLY]
    total_ids = [str(r.id) for r in rows if (r.quota_period or PERIOD_MONTHLY) == PERIOD_TOTAL]
    month_start, resets_at = monthly_window(now)

    sums: dict[str, int] = {}
    async with sf() as session:
        conditions = []
        if monthly_ids:
            conditions.append((RunRow.user_id.in_(monthly_ids)) & (RunRow.created_at >= month_start))
        if total_ids:
            conditions.append(RunRow.user_id.in_(total_ids))
        if conditions:
            stmt = select(RunRow.user_id, func.coalesce(func.sum(RunRow.total_tokens), 0)).where(RunRow.operation_kind == _RUN_KIND, or_(*conditions)).group_by(RunRow.user_id)
            for user_id, total in (await session.execute(stmt)).all():
                sums[str(user_id)] = int(total or 0)

    result: dict[str, QuotaStatus] = {}
    for r in rows:
        user_id = str(r.id)
        period = r.quota_period or PERIOD_MONTHLY
        result[user_id] = QuotaStatus(
            user_id=user_id,
            quota_tokens=r.quota_tokens,
            quota_period=period,
            used_tokens=sums.get(user_id, 0),
            window_start=resolve_window(period, now)[0],
            resets_at=resets_at if period == PERIOD_MONTHLY else None,
        )
    return result


async def enforce_run_quota(user_id: str | None) -> None:
    """Reject a run when the account has spent its allowance.

    Fails open: an unknown account (synthetic internal principals) or a
    deployment without an accounting store must not block work, so only a
    *known, exhausted* quota raises.

    This is an admission check, not a reservation. Tokens are known only after
    a run finishes, so concurrent runs can overshoot by roughly one run's worth;
    the alternative (reserve the model's max, reconcile later) costs a lease per
    run for a bound nobody has asked for yet.
    """
    if not user_id:
        return
    try:
        status = await status_for_user(user_id)
    except QuotaUnavailableError:
        return
    except Exception:
        # Accounting must not become a single point of failure for every run.
        logger.warning("Quota check failed for user %s; admitting the run", user_id, exc_info=True)
        return
    if status is None or not status.exhausted:
        return
    raise HTTPException(
        status_code=429,
        detail={
            "code": "quota_exceeded",
            "message": "Token quota exhausted",
            "used_tokens": status.used_tokens,
            "quota_tokens": status.quota_tokens,
            "quota_period": status.quota_period,
            "resets_at": status.resets_at.isoformat() if status.resets_at else None,
        },
    )


# ── Increase requests ────────────────────────────────────────────────────


def _row_to_request(row: QuotaRequestRow, *, user_email: str | None = None, decided_by_email: str | None = None) -> dict:
    return {
        "id": row.id,
        "user_id": row.user_id,
        "user_email": user_email,
        "requested_tokens": row.requested_tokens,
        "reason": row.reason,
        "status": row.status,
        "granted_tokens": row.granted_tokens,
        "decided_by": row.decided_by,
        "decided_by_email": decided_by_email,
        "decided_at": row.decided_at,
        "created_at": row.created_at,
    }


async def create_request(user_id: str, requested_tokens: int, reason: str | None) -> dict:
    """Record one request, superseding the account's open one.

    One open request per account keeps the admin inbox honest: otherwise a user
    tapping "request" three times looks like three separate asks.

    The earlier ask is marked ``superseded`` instead of being overwritten, so
    "what did this account ask for before, and when" survives the edit. Rows
    are ordered by ``created_at``, which is enough to read the sequence; no
    pointer to the replacing row is stored because nothing needs to walk it.
    """
    sf = _session_factory()
    async with sf() as session:
        open_requests = (
            await session.execute(
                select(QuotaRequestRow).where(
                    QuotaRequestRow.user_id == user_id,
                    QuotaRequestRow.status == REQUEST_PENDING,
                )
            )
        ).scalars()
        for previous in open_requests:
            previous.status = REQUEST_SUPERSEDED
        row = QuotaRequestRow(
            id=str(uuid4()),
            user_id=user_id,
            requested_tokens=requested_tokens,
            reason=reason,
            status=REQUEST_PENDING,
        )
        session.add(row)
        await session.commit()
        return _row_to_request(row)


async def list_requests(*, user_id: str | None = None, status: str | None = None, limit: int = 100) -> list[dict]:
    """Request history newest first, with applicant and decider emails.

    Emails are joined rather than copied into the row: an operator reading the
    inbox needs to know who asked, and an account's address can change. The
    join is outer so a row whose account is missing still renders, carrying its
    raw ``user_id`` — deleting an account removes its requests, but a row can
    outlive the lookup in other paths (synthetic principals, or a decision
    attributed to an account removed later).
    """
    sf = _session_factory()
    applicant = aliased(UserRow)
    decider = aliased(UserRow)
    stmt = (
        select(QuotaRequestRow, applicant.email, decider.email)
        .join(applicant, applicant.id == QuotaRequestRow.user_id, isouter=True)
        .join(decider, decider.id == QuotaRequestRow.decided_by, isouter=True)
        .order_by(QuotaRequestRow.created_at.desc())
        .limit(limit)
    )
    if user_id is not None:
        stmt = stmt.where(QuotaRequestRow.user_id == user_id)
    if status is not None:
        stmt = stmt.where(QuotaRequestRow.status == status)
    async with sf() as session:
        rows = (await session.execute(stmt)).all()
    return [_row_to_request(row, user_email=user_email, decided_by_email=decided_by_email) for row, user_email, decided_by_email in rows]


async def decide_request(request_id: str, *, approve: bool, decided_by: str, granted_tokens: int | None = None) -> dict | None:
    """Approve or reject one pending request.

    Approval sets the account's absolute allowance (``granted_tokens`` when the
    operator adjusted the ask, otherwise the requested amount) — a quota is an
    allowance for a period, not a delta, and adding deltas would make "how much
    does this user have" answerable only by replaying history. The decision row
    keeps the amount so the change stays attributable.
    """
    sf = _session_factory()
    async with sf() as session:
        row = await session.get(QuotaRequestRow, request_id)
        if row is None:
            return None
        if row.status != REQUEST_PENDING:
            raise ValueError(f"request already {row.status}")
        row.status = REQUEST_APPROVED if approve else REQUEST_REJECTED
        row.decided_by = decided_by
        row.decided_at = _utc_now()
        if approve:
            amount = granted_tokens if granted_tokens is not None else row.requested_tokens
            row.granted_tokens = amount
            applicant = await session.get(UserRow, row.user_id)
            if applicant is not None:
                applicant.quota_tokens = amount
        await session.commit()
        # The console renders this response directly, so resolve both addresses
        # here rather than forcing the caller into a second round trip.
        applicant = await session.get(UserRow, row.user_id)
        decider = await session.get(UserRow, decided_by)
        return _row_to_request(
            row,
            user_email=applicant.email if applicant is not None else None,
            decided_by_email=decider.email if decider is not None else None,
        )
