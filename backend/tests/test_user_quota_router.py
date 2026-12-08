"""Token-quota surfaces: accounting math, admin management and self-service.

The router tests use a fake repository and monkeypatched accounting instead of a
database: what they pin down is the HTTP contract (status codes, payloads, the
admin guard) and the wiring from route to repository. The window math and the
``QuotaStatus`` verdicts are pure functions and are tested directly.
"""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import uuid4

import pytest
from _router_auth_helpers import make_authed_test_app
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.gateway.auth.models import User
from app.gateway.auth.repositories.base import LastActiveAdminError, UserNotFoundError
from app.gateway.deps import get_user_repository
from app.gateway.quota import PERIOD_MONTHLY, PERIOD_TOTAL, QuotaStatus, monthly_window, resolve_window
from app.gateway.routers import admin_users, quota


def _make_user(*, system_role: str = "user", email: str = "u@example.com", quota_tokens: int | None = None, quota_period: str = PERIOD_MONTHLY) -> User:
    return User(id=uuid4(), email=email, system_role=system_role, quota_tokens=quota_tokens, quota_period=quota_period)


class _FakeRepo:
    def __init__(self, users: list[User]) -> None:
        self.users = {str(u.id): u for u in users}
        self.created: list[tuple[str, str | None, int | None, str]] = []
        self.deleted: list[str] = []
        self.password_resets: list[str] = []

    async def list_users(self) -> list[User]:
        return list(self.users.values())

    async def get_user_by_id(self, user_id: str) -> User | None:
        return self.users.get(user_id)

    async def count_admin_users(self) -> int:
        return sum(1 for u in self.users.values() if u.system_role == "admin")

    async def update_quota(self, user_id: str, quota_tokens: int | None, quota_period: str) -> User:
        user = self.users.get(user_id)
        if user is None:
            raise UserNotFoundError(user_id)
        user.quota_tokens = quota_tokens
        user.quota_period = quota_period
        self.created.append(("quota", user_id, quota_tokens, quota_period))
        return user

    async def set_password_hash(self, user_id: str, password_hash: str) -> User:
        user = self.users.get(user_id)
        if user is None:
            raise UserNotFoundError(user_id)
        user.password_hash = password_hash
        self.password_resets.append(user_id)
        return user

    async def delete_user(self, user_id: str) -> None:
        user = self.users.get(user_id)
        if user is None:
            raise UserNotFoundError(user_id)
        if user.system_role == "admin" and not user.disabled:
            active = sum(1 for u in self.users.values() if u.system_role == "admin" and not u.disabled)
            if active <= 1:
                raise LastActiveAdminError("cannot delete the last remaining active admin")
        self.deleted.append(user_id)
        self.users.pop(user_id, None)


def _client(monkeypatch, *, caller: User, repo: _FakeRepo, routers=(admin_users.router,)) -> TestClient:
    app: FastAPI = make_authed_test_app(user_factory=lambda: caller)
    for router in routers:
        app.include_router(router)
    app.dependency_overrides[get_user_repository] = lambda: repo
    monkeypatch.setattr(admin_users, "assignable_role_names", lambda: {"admin", "user"})
    return TestClient(app)


# ── Accounting math ──────────────────────────────────────────────────────


def test_monthly_window_is_the_utc_calendar_month():
    start, next_start = monthly_window(datetime(2026, 12, 8, 15, 22, tzinfo=UTC))
    assert start == datetime(2026, 12, 1, tzinfo=UTC)
    assert next_start == datetime(2027, 1, 1, tzinfo=UTC)


def test_monthly_window_rolls_over_in_december():
    _, next_start = monthly_window(datetime(2026, 12, 31, 23, 59, tzinfo=UTC))
    assert next_start == datetime(2027, 1, 1, tzinfo=UTC)


def test_total_period_has_no_window():
    assert resolve_window(PERIOD_TOTAL, datetime(2026, 12, 8, tzinfo=UTC)) == (None, None)


def test_status_verdicts():
    unlimited = QuotaStatus(user_id="u", quota_tokens=None, quota_period=PERIOD_TOTAL, used_tokens=10_000, window_start=None, resets_at=None)
    assert unlimited.unlimited and unlimited.remaining_tokens is None and not unlimited.exhausted

    exhausted = QuotaStatus(user_id="u", quota_tokens=100, quota_period=PERIOD_MONTHLY, used_tokens=100, window_start=None, resets_at=None)
    assert exhausted.exhausted and exhausted.remaining_tokens == 0

    over = QuotaStatus(user_id="u", quota_tokens=100, quota_period=PERIOD_MONTHLY, used_tokens=150, window_start=None, resets_at=None)
    assert over.remaining_tokens == 0


# ── Admin management ─────────────────────────────────────────────────────


def test_non_admin_cannot_touch_quota(monkeypatch):
    user = _make_user()
    repo = _FakeRepo([user])
    client = _client(monkeypatch, caller=user, repo=repo)

    assert client.put(f"/api/v1/admin/users/{user.id}/quota", json={"quota_tokens": 1000}).status_code == 403
    assert client.delete(f"/api/v1/admin/users/{user.id}").status_code == 403
    assert client.post("/api/v1/admin/users", json={"email": "x@example.com", "password": "Sup3rSecret!"}).status_code == 403
    assert repo.created == [] and repo.deleted == []


def test_admin_sets_and_clears_quota(monkeypatch):
    admin = _make_user(system_role="admin", email="a@example.com")
    target = _make_user(email="t@example.com")
    repo = _FakeRepo([admin, target])
    client = _client(monkeypatch, caller=admin, repo=repo)

    response = client.put(f"/api/v1/admin/users/{target.id}/quota", json={"quota_tokens": 50_000, "quota_period": "monthly"})
    assert response.status_code == 200
    assert response.json()["quota_tokens"] == 50_000

    cleared = client.put(f"/api/v1/admin/users/{target.id}/quota", json={"quota_tokens": None})
    assert cleared.status_code == 200
    assert cleared.json()["quota_tokens"] is None


def test_unknown_period_rejected(monkeypatch):
    admin = _make_user(system_role="admin")
    repo = _FakeRepo([admin])
    client = _client(monkeypatch, caller=admin, repo=repo)

    response = client.put(f"/api/v1/admin/users/{admin.id}/quota", json={"quota_tokens": 10, "quota_period": "weekly"})
    assert response.status_code == 422


def test_admin_deletes_user_but_not_the_last_admin(monkeypatch):
    admin = _make_user(system_role="admin")
    other = _make_user(email="o@example.com")
    repo = _FakeRepo([admin, other])
    client = _client(monkeypatch, caller=admin, repo=repo)

    assert client.delete(f"/api/v1/admin/users/{other.id}").status_code == 204
    assert repo.deleted == [str(other.id)]

    # The caller is now the only active admin: deleting itself is refused.
    assert client.delete(f"/api/v1/admin/users/{admin.id}").status_code == 409


def test_admin_resets_password(monkeypatch):
    admin = _make_user(system_role="admin")
    target = _make_user(email="t@example.com")
    repo = _FakeRepo([admin, target])
    client = _client(monkeypatch, caller=admin, repo=repo)

    response = client.post(f"/api/v1/admin/users/{target.id}/reset-password", json={"new_password": "An0therSecret!"})
    assert response.status_code == 200
    assert repo.password_resets == [str(target.id)]


def test_admin_created_account_keeps_requested_quota(monkeypatch):
    admin = _make_user(system_role="admin")
    repo = _FakeRepo([admin])
    created = _make_user(email="new@example.com")

    class _Provider:
        async def create_user(self, *, email: str, password: str, system_role: str, needs_setup: bool) -> User:
            assert needs_setup is False
            # The real provider writes the row; the fake repository has to see
            # it so the follow-up quota write can find the account.
            repo.users[str(created.id)] = created
            return created

    monkeypatch.setattr(admin_users, "get_local_provider", lambda: _Provider())
    client = _client(monkeypatch, caller=admin, repo=repo)

    response = client.post(
        "/api/v1/admin/users",
        json={"email": "new@example.com", "password": "Sup3rSecret!", "system_role": "user", "quota_tokens": 20_000},
    )

    assert response.status_code == 201
    assert repo.created == [("quota", str(created.id), 20_000, "monthly")]


def test_created_account_rejects_common_password(monkeypatch):
    admin = _make_user(system_role="admin")
    repo = _FakeRepo([admin])
    client = _client(monkeypatch, caller=admin, repo=repo)

    response = client.post("/api/v1/admin/users", json={"email": "new@example.com", "password": "password123"})

    assert response.status_code == 400


# ── Self-service ─────────────────────────────────────────────────────────


def test_my_quota_payload(monkeypatch):
    user = _make_user()
    repo = _FakeRepo([user])
    client = _client(monkeypatch, caller=user, repo=repo, routers=(quota.router,))

    async def _status(user_id: str):
        return QuotaStatus(user_id=user_id, quota_tokens=1000, quota_period=PERIOD_MONTHLY, used_tokens=250, window_start=datetime(2026, 12, 1, tzinfo=UTC), resets_at=datetime(2027, 1, 1, tzinfo=UTC))

    monkeypatch.setattr(quota, "status_for_user", _status)

    body = client.get("/api/v1/quota/me").json()

    assert body["used_tokens"] == 250
    assert body["remaining_tokens"] == 750
    assert body["quota_period"] == PERIOD_MONTHLY


def test_request_quota_records_ask(monkeypatch):
    user = _make_user()
    repo = _FakeRepo([user])
    client = _client(monkeypatch, caller=user, repo=repo, routers=(quota.router,))
    captured: dict = {}

    async def _create(user_id: str, requested: int, reason: str | None):
        captured.update(user_id=user_id, requested=requested, reason=reason)
        return {"id": "req-1", "status": "pending", "requested_tokens": requested}

    monkeypatch.setattr(quota, "create_request", _create)

    response = client.post("/api/v1/quota/requests", json={"requested_tokens": 200_000, "reason": "monthly report"})

    assert response.status_code == 201
    assert captured == {"user_id": str(user.id), "requested": 200_000, "reason": "monthly report"}


def test_admin_quota_listing_joins_usage(monkeypatch):
    admin = _make_user(system_role="admin")
    alice = _make_user(email="alice@example.com", quota_tokens=100)
    bob = _make_user(email="bob@example.com")
    repo = _FakeRepo([admin, alice, bob])
    client = _client(monkeypatch, caller=admin, repo=repo, routers=(quota.admin_router,))

    async def _statuses(user_ids: list[str]):
        return {
            str(alice.id): QuotaStatus(str(alice.id), 100, PERIOD_MONTHLY, 120, datetime(2026, 12, 1, tzinfo=UTC), datetime(2027, 1, 1, tzinfo=UTC)),
            str(bob.id): QuotaStatus(str(bob.id), None, PERIOD_TOTAL, 4000, None, None),
            str(admin.id): QuotaStatus(str(admin.id), None, PERIOD_TOTAL, 0, None, None),
        }

    monkeypatch.setattr(quota, "statuses_for_users", _statuses)

    body = client.get("/api/v1/admin/quotas").json()
    rows = {row["email"]: row for row in body["users"]}

    assert rows["alice@example.com"]["remaining_tokens"] == 0
    assert rows["bob@example.com"]["quota_tokens"] is None
    assert rows["bob@example.com"]["used_tokens"] == 4000


def test_decision_conflict_maps_to_409(monkeypatch):
    admin = _make_user(system_role="admin")
    repo = _FakeRepo([admin])
    client = _client(monkeypatch, caller=admin, repo=repo, routers=(quota.admin_router,))

    async def _decide(*args, **kwargs):
        raise ValueError("request already approved")

    monkeypatch.setattr(quota, "decide_request", _decide)

    response = client.post("/api/v1/admin/quota-requests/req-1/decide", json={"approve": True})

    assert response.status_code == 409


@pytest.mark.parametrize("tokens", [0, -5])
def test_request_rejects_non_positive_amount(monkeypatch, tokens):
    user = _make_user()
    client = _client(monkeypatch, caller=user, repo=_FakeRepo([user]), routers=(quota.router,))

    assert client.post("/api/v1/quota/requests", json={"requested_tokens": tokens}).status_code == 422
