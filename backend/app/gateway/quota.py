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
from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import aliased

from deerflow.persistence.engine import get_session_factory
from deerflow.persistence.quota.model import (
    REQUEST_APPROVED,
    REQUEST_PENDING,
    REQUEST_REJECTED,
    REQUEST_SUPERSEDED,
    QuotaRequestRow,
)
from deerflow.persistence.run.model import RunRow
from deerflow.persistence.user.model import UserRow
from deerflow.utils.time import coerce_iso

logger = logging.getLogger(__name__)

PERIOD_MONTHLY = "monthly"
PERIOD_TOTAL = "total"
PERIODS = (PERIOD_MONTHLY, PERIOD_TOTAL)

# Request states are defined with the model so the user repository can close an
# open ask when its account is deleted without importing this module. They are
# imported here because the routers read them from this module.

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


def _row_to_request(row: QuotaRequestRow, *, user_email: str | None = None, decided_by_email: str | None = None, user_deleted: bool = False) -> dict:
    return {
        "id": row.id,
        "user_id": row.user_id,
        "user_email": user_email,
        "user_deleted": user_deleted,
        "requested_tokens": row.requested_tokens,
        "reason": row.reason,
        "status": row.status,
        "granted_tokens": row.granted_tokens,
        "decided_by": row.decided_by,
        "decided_by_email": decided_by_email,
        # Both stamps leave as ISO 8601 *with an offset*. SQLite drops tzinfo on
        # read, so a bare ``datetime`` here serialized to "2026-12-11T07:57:49" —
        # a UTC wall clock with nothing saying so. A browser reads an offset-less
        # ISO string as *its own* local time, so an operator at UTC+08:00 saw an
        # ask made minutes earlier stamped "07:57" instead of "15:57". ``coerce_iso``
        # re-attaches UTC, which keeps the instant unambiguous for every client.
        "decided_at": coerce_iso(row.decided_at) or None,
        "created_at": coerce_iso(row.created_at),
    }


async def create_request(user_id: str, requested_tokens: int, reason: str | None) -> dict:
    """Record one request, superseding the account's open one.

    One open request per account keeps the admin inbox honest: otherwise a user
    tapping "request" three times looks like three separate asks.

    The earlier ask is marked ``superseded`` instead of being overwritten, so
    "what did this account ask for before, and when" survives the edit. Rows
    are ordered by ``created_at``, which is enough to read the sequence; no
    pointer to the replacing row is stored because nothing needs to walk it.

    The applicant's address is copied onto the row: the request has to stay
    readable after the account is deleted, and a join cannot answer that.
    """
    sf = _session_factory()
    async with sf() as session:
        applicant = await session.get(UserRow, user_id)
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
            user_email=applicant.email if applicant is not None else None,
            requested_tokens=requested_tokens,
            reason=reason,
            status=REQUEST_PENDING,
        )
        session.add(row)
        await session.commit()
        return _row_to_request(row, user_email=row.user_email)


async def list_requests(*, user_id: str | None = None, status: str | None = None, limit: int = 100) -> list[dict]:
    """Request history newest first, with applicant and decider addresses.

    The live address wins while the account exists — it is the one an operator
    would message today. The snapshot on the row answers for accounts that were
    deleted afterwards, which is the case this history exists for. ``user_deleted``
    tells the console which of the two it is looking at, so a removed account is
    labelled rather than silently renamed.
    """
    sf = _session_factory()
    applicant = aliased(UserRow)
    decider = aliased(UserRow)
    stmt = (
        select(QuotaRequestRow, applicant.id, applicant.email, decider.email)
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
    return [
        _row_to_request(
            row,
            user_email=live_email or row.user_email,
            decided_by_email=live_decider_email or row.decided_by_email,
            user_deleted=applicant_id is None,
        )
        for row, applicant_id, live_email, live_decider_email in rows
    ]


async def decide_request(request_id: str, *, approve: bool, decided_by: str, granted_tokens: int | None = None) -> dict | None:
    """Approve or reject one pending request.

    Approval **adds** to the account's allowance (``granted_tokens`` when the
    operator adjusted the ask, otherwise the requested amount) and the decision
    row records that increment. A grant is an increase, so replacing the number
    would shrink it: approving 1_000 for an account that already had 10_000 and
    spent it must leave 11_000 available, not 1_000 — otherwise the account
    reads as "10.0k used of 1.0k" and every run is blocked.

    That makes ``users.quota_tokens`` the sum of everything ever granted, which
    is the number an operator and the account both mean by "my allowance".

    An account with ``quota_tokens IS NULL`` is unlimited, and there is no
    number to add to; approving its request leaves the allowance unlimited
    rather than quietly capping an account that had no cap. Setting an absolute
    allowance stays a separate operation (``PUT /admin/users/{id}/quota``).
    """
    sf = _session_factory()
    async with sf() as session:
        row = await session.get(QuotaRequestRow, request_id)
        if row is None:
            return None
        if row.status != REQUEST_PENDING:
            raise ValueError(f"request already {row.status}")
        applicant = await session.get(UserRow, row.user_id)
        decider = await session.get(UserRow, decided_by)
        row.status = REQUEST_APPROVED if approve else REQUEST_REJECTED
        row.decided_by = decided_by
        row.decided_at = _utc_now()
        # Both addresses are copied onto the row at decision time: this row is
        # the record of "who asked, who granted, how much", and it must stay
        # readable once either account is deleted.
        if applicant is not None:
            row.user_email = applicant.email
        if decider is not None:
            row.decided_by_email = decider.email
        if approve:
            amount = granted_tokens if granted_tokens is not None else row.requested_tokens
            row.granted_tokens = amount
            # The addition runs in SQL rather than read-modify-write, so two
            # operators approving two requests for one account at the same time
            # cannot lose one of the increments. The ``IS NOT NULL`` guard is
            # what keeps an unlimited account unlimited.
            await session.execute(
                update(UserRow).where(UserRow.id == row.user_id, UserRow.quota_tokens.is_not(None)).values(quota_tokens=UserRow.quota_tokens + amount).execution_options(synchronize_session=False),
            )
        await session.commit()
        # The console renders this response directly, so resolve both addresses
        # here rather than forcing the caller into a second round trip.
        return _row_to_request(
            row,
            user_email=applicant.email if applicant is not None else row.user_email,
            decided_by_email=decider.email if decider is not None else row.decided_by_email,
            user_deleted=applicant is None,
        )
