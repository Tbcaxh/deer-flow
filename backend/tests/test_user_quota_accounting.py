"""Quota accounting against a real schema.

The router tests stub the accounting out; this suite proves the accounting
itself: that the migration applies, that the window sum reads exactly the runs
the period covers, and that admission rejects an exhausted account with the
structured 429 the frontend renders.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
import pytest_asyncio
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.gateway import quota as quota_mod
from app.gateway.auth.repositories.sqlite import SQLiteUserRepository
from deerflow.persistence import bootstrap
from deerflow.persistence.quota.model import QuotaRequestRow
from deerflow.persistence.run.model import RunRow
from deerflow.persistence.user.model import UserRow

pytestmark = pytest.mark.asyncio


@pytest_asyncio.fixture
async def sf(tmp_path, monkeypatch):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'quota.db'}")
    await bootstrap.bootstrap_schema(engine, backend="sqlite")
    # Match the engine's own factory (expire_on_commit=False): the service
    # reads attributes off rows it just committed, and a plain factory would
    # turn that read into lazy IO inside a sync accessor.
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    # The service resolves the process-wide factory; point it at this database.
    monkeypatch.setattr(quota_mod, "get_session_factory", lambda: session_factory)
    try:
        yield session_factory
    finally:
        await engine.dispose()


async def _user(sf, *, quota_tokens: int | None = None, period: str = "monthly") -> str:
    user_id = str(uuid4())
    async with sf() as session:
        session.add(UserRow(id=user_id, email=f"{user_id[:8]}@example.com", system_role="user", needs_setup=False, token_version=0, quota_tokens=quota_tokens, quota_period=period))
        await session.commit()
    return user_id


async def _run(sf, user_id: str, tokens: int, *, created_at: datetime | None = None, operation_kind: str = "run") -> None:
    async with sf() as session:
        row = RunRow(
            run_id=str(uuid4()),
            thread_id=str(uuid4()),
            user_id=user_id,
            status="success",
            operation_kind=operation_kind,
            total_tokens=tokens,
        )
        if created_at is not None:
            row.created_at = created_at
        session.add(row)
        await session.commit()


def _this_month(now: datetime | None = None) -> datetime:
    now = now or datetime.now(UTC)
    return now.replace(day=1, hour=1, minute=0, second=0, microsecond=0)


async def test_monthly_window_sums_only_the_current_month(sf):
    user_id = await _user(sf, quota_tokens=1000)
    await _run(sf, user_id, 300)
    await _run(sf, user_id, 200)
    # Last month: outside a monthly window, so it must not count.
    await _run(sf, user_id, 5000, created_at=_this_month() - timedelta(days=3))

    status = await quota_mod.status_for_user(user_id)

    assert status is not None
    assert status.used_tokens == 500
    assert status.remaining_tokens == 500
    assert not status.exhausted
    assert status.resets_at is not None and status.resets_at > datetime.now(UTC)


async def test_total_window_sums_all_history(sf):
    user_id = await _user(sf, quota_tokens=1000, period="total")
    await _run(sf, user_id, 300)
    await _run(sf, user_id, 900, created_at=_this_month() - timedelta(days=60))

    status = await quota_mod.status_for_user(user_id)

    assert status is not None
    assert status.used_tokens == 1200
    assert status.exhausted
    assert status.resets_at is None


async def test_bookkeeping_rows_are_not_billed(sf):
    user_id = await _user(sf, quota_tokens=100)
    await _run(sf, user_id, 40)
    await _run(sf, user_id, 900, operation_kind="coordination")

    status = await quota_mod.status_for_user(user_id)

    assert status is not None and status.used_tokens == 40


async def test_unlimited_account_is_never_exhausted(sf):
    user_id = await _user(sf, quota_tokens=None)
    await _run(sf, user_id, 10_000_000)

    status = await quota_mod.status_for_user(user_id)

    assert status is not None
    assert status.unlimited and status.remaining_tokens is None
    await quota_mod.enforce_run_quota(user_id)


async def test_exhausted_account_is_rejected_at_admission(sf):
    user_id = await _user(sf, quota_tokens=100)
    await _run(sf, user_id, 100)

    with pytest.raises(HTTPException) as excinfo:
        await quota_mod.enforce_run_quota(user_id)

    assert excinfo.value.status_code == 429
    detail = excinfo.value.detail
    assert detail["code"] == "quota_exceeded"
    assert detail["used_tokens"] == 100
    assert detail["quota_tokens"] == 100


async def test_unknown_account_and_missing_id_pass_through(sf):
    # Synthetic principals (auth-disabled mode, channel workers) have no row.
    await quota_mod.enforce_run_quota(str(uuid4()))
    await quota_mod.enforce_run_quota(None)


async def test_batch_statuses_mix_periods(sf):
    monthly = await _user(sf, quota_tokens=1000, period="monthly")
    total = await _user(sf, quota_tokens=1000, period="total")
    await _run(sf, monthly, 100)
    await _run(sf, monthly, 4000, created_at=_this_month() - timedelta(days=40))
    await _run(sf, total, 700)
    await _run(sf, total, 800, created_at=_this_month() - timedelta(days=40))

    statuses = await quota_mod.statuses_for_users([monthly, total])

    assert statuses[monthly].used_tokens == 100
    assert statuses[total].used_tokens == 1500


async def test_repeat_request_supersedes_the_open_one(sf):
    user_id = await _user(sf, quota_tokens=20_000)

    first = await quota_mod.create_request(user_id, 50_000, "initial ask")
    second = await quota_mod.create_request(user_id, 80_000, "raised the ask")

    async with sf() as session:
        rows = (await session.execute(select(QuotaRequestRow).where(QuotaRequestRow.user_id == user_id).order_by(QuotaRequestRow.created_at))).scalars().all()
    assert len(rows) == 2, "the earlier ask is superseded, not overwritten"
    by_id = {row.id: row for row in rows}
    assert by_id[first["id"]].status == "superseded"
    assert by_id[second["id"]].status == "pending"
    assert by_id[first["id"]].requested_tokens == 50_000, "a superseded row keeps what was asked at the time"
    assert by_id[first["id"]].reason == "initial ask"
    assert first["id"] != second["id"] and second["requested_tokens"] == 80_000

    inbox = await quota_mod.list_requests(status="pending")
    assert [item["id"] for item in inbox] == [second["id"]], "only the open ask reaches the admin inbox"

    history = await quota_mod.list_requests(user_id=user_id)
    assert [item["user_email"] for item in history] == [f"{user_id[:8]}@example.com"] * 2, "the inbox carries the applicant's address, not a bare id"

    decided = await quota_mod.decide_request(second["id"], approve=True, decided_by=str(uuid4()))

    assert decided is not None
    assert decided["status"] == "approved"
    assert decided["granted_tokens"] == 80_000

    status = await quota_mod.status_for_user(user_id)
    assert status is not None
    assert status.quota_tokens == 100_000, "the grant adds to what the account already had"
    assert status.remaining_tokens == 100_000

    with pytest.raises(ValueError):
        await quota_mod.decide_request(second["id"], approve=False, decided_by=str(uuid4()))


async def test_approval_adds_to_the_allowance_instead_of_replacing_it(sf):
    """Approving must not shrink the allowance to the newest ask.

    The reported symptom: an account with 10k that had spent 10k asked for 1k,
    the operator approved, and the console read "10.0k used of 1.0k" with every
    run blocked.
    """
    user_id = await _user(sf, quota_tokens=10_000)
    await _run(sf, user_id, 10_000)
    request = await quota_mod.create_request(user_id, 1_000, "ran out")

    await quota_mod.decide_request(request["id"], approve=True, decided_by=str(uuid4()))

    status = await quota_mod.status_for_user(user_id)
    assert status is not None
    assert status.quota_tokens == 11_000, "the allowance is the sum of the grants, not the last one"
    assert status.used_tokens == 10_000
    assert status.remaining_tokens == 1_000
    await quota_mod.enforce_run_quota(user_id)  # the admission gate lets the account run again


async def test_a_reduced_grant_adds_only_what_was_granted(sf):
    user_id = await _user(sf, quota_tokens=5_000)
    request = await quota_mod.create_request(user_id, 50_000, "big ask")

    await quota_mod.decide_request(request["id"], approve=True, decided_by=str(uuid4()), granted_tokens=7_000)

    status = await quota_mod.status_for_user(user_id)
    assert status is not None and status.quota_tokens == 12_000


async def test_successive_approvals_stack_on_the_running_total(sf):
    """Each approval adds to what the account already has, not to its first number."""
    user_id = await _user(sf, quota_tokens=10_000)
    admin_id = str(uuid4())

    for amount in (1_000, 2_500):
        request = await quota_mod.create_request(user_id, amount, None)
        await quota_mod.decide_request(request["id"], approve=True, decided_by=admin_id)

    status = await quota_mod.status_for_user(user_id)
    assert status is not None and status.quota_tokens == 13_500


async def test_approval_leaves_an_unlimited_allowance_unlimited(sf):
    """There is no number to add to, and approving must not invent a cap."""
    user_id = await _user(sf, quota_tokens=None)
    request = await quota_mod.create_request(user_id, 5_000, "just checking")

    decided = await quota_mod.decide_request(request["id"], approve=True, decided_by=str(uuid4()))

    assert decided is not None and decided["status"] == "approved"
    assert decided["granted_tokens"] == 5_000, "the decision is still recorded"
    status = await quota_mod.status_for_user(user_id)
    assert status is not None and status.quota_tokens is None


async def test_rejection_leaves_the_allowance_untouched(sf):
    user_id = await _user(sf, quota_tokens=1000)
    request = await quota_mod.create_request(user_id, 90_000, None)

    await quota_mod.decide_request(request["id"], approve=False, decided_by=str(uuid4()))

    status = await quota_mod.status_for_user(user_id)
    assert status is not None and status.quota_tokens == 1000


async def test_deleting_an_account_keeps_its_request_history(sf):
    """The ask outlives the account: it is the record an operator is asked about."""
    user_id = await _user(sf, quota_tokens=1000)
    request = await quota_mod.create_request(user_id, 90_000, "for the quarter")

    await SQLiteUserRepository(sf).delete_user(user_id)

    async with sf() as session:
        row = await session.get(QuotaRequestRow, request["id"])
    assert row is not None, "deleting the account must not delete its requests"
    assert row.status == "cancelled", "an unactionable ask is closed, not left in the inbox"
    assert row.user_email == f"{user_id[:8]}@example.com", "the address is snapshotted before the account goes"

    history = await quota_mod.list_requests(user_id=user_id)
    assert len(history) == 1
    assert history[0]["status"] == "cancelled"
    assert history[0]["user_email"] == f"{user_id[:8]}@example.com", "the history still names the applicant"
    assert history[0]["user_deleted"] is True

    assert await quota_mod.list_requests(status="pending") == [], "nothing unactionable stays in the inbox"


async def test_a_decided_request_survives_both_accounts(sf):
    user_id = await _user(sf)
    admin_id = await _user(sf)
    request = await quota_mod.create_request(user_id, 20_000, "trial")
    await quota_mod.decide_request(request["id"], approve=True, decided_by=admin_id, granted_tokens=15_000)

    await SQLiteUserRepository(sf).delete_user(user_id)
    await SQLiteUserRepository(sf).delete_user(admin_id)

    history = await quota_mod.list_requests(status="approved")

    assert [item["id"] for item in history] == [request["id"]]
    assert history[0]["granted_tokens"] == 15_000
    assert history[0]["user_email"] == f"{user_id[:8]}@example.com", "the applicant stays identifiable"
    assert history[0]["decided_by_email"] == f"{admin_id[:8]}@example.com", "the decider stays identifiable"
    assert history[0]["user_deleted"] is True


async def test_request_stamps_name_their_zone(sf):
    """The reported symptom: an ask made at 15:57 local (07:57 UTC) reached the
    operator's inbox stamped "07:57", eight hours behind their clock.

    SQLite drops tzinfo on read, so the row's stamp reached the wire as a bare
    UTC wall clock; a browser reads an offset-less ISO string as *its own* local
    time. Every stamp must therefore carry an explicit offset.
    """
    user_id = await _user(sf)
    request = await quota_mod.create_request(user_id, 50_000, "more room")

    stamps = [request["created_at"]]
    assert request["decided_at"] is None, "an open ask has no decision instant"

    decided = await quota_mod.decide_request(request["id"], approve=True, decided_by=str(uuid4()))
    assert decided is not None
    stamps += [decided["created_at"], decided["decided_at"]]

    # The history read goes through the same serializer as the create/decide
    # responses, so it is pinned too — the inbox is where the bug was reported.
    stamps += [item["created_at"] for item in await quota_mod.list_requests(user_id=user_id)]

    for stamp in stamps:
        parsed = datetime.fromisoformat(stamp)
        assert parsed.tzinfo is not None, f"{stamp} has no offset: a browser would read it as local time"
        assert parsed.utcoffset() == timedelta(0), f"{stamp} is not the UTC instant that was stored"

    created = datetime.fromisoformat(request["created_at"])
    assert abs(datetime.now(UTC) - created) < timedelta(minutes=5), "the stamp is the instant the ask was recorded"
