"""Tests for the POST /api/v1/auth/initialize endpoint.

Covers: first-boot admin creation, rejection when system already
initialized, password strength validation,
and public accessibility (no auth cookie required).
"""

import asyncio
import os
import stat

import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("AUTH_JWT_SECRET", "test-secret-key-initialize-admin-min-32")
# The first admin requires the host-minted setup token; pin it so the payloads
# below do not have to read a file off disk. The file-minting cases unpin it.
os.environ.setdefault("DEER_FLOW_SETUP_TOKEN", "test-setup-token")

from app.gateway.auth.config import AuthConfig, set_auth_config

_TEST_SECRET = "test-secret-key-initialize-admin-min-32"
_SETUP_TOKEN = "test-setup-token"


@pytest.fixture(autouse=True)
def _setup_auth(tmp_path, monkeypatch):
    """Fresh SQLite engine + auth config per test."""
    from app.gateway import deps
    from app.gateway.auth import login_throttle
    from app.gateway.routers.auth import _SETUP_STATUS_CACHE, _SETUP_STATUS_INFLIGHT
    from deerflow.persistence.engine import close_engine, init_engine

    set_auth_config(AuthConfig(jwt_secret=_TEST_SECRET))
    url = f"sqlite+aiosqlite:///{tmp_path}/init_admin.db"
    asyncio.run(init_engine("sqlite", url=url, sqlite_dir=str(tmp_path)))
    deps._cached_local_provider = None
    deps._cached_repo = None
    # /initialize now counts failed setup-token attempts in the shared login
    # throttle. Drop the cached store so it re-resolves against this test's
    # fresh database instead of the previous test's disposed engine.
    monkeypatch.setattr(login_throttle, "_store", None)
    _SETUP_STATUS_CACHE.clear()
    _SETUP_STATUS_INFLIGHT.clear()
    try:
        yield
    finally:
        deps._cached_local_provider = None
        deps._cached_repo = None
        _SETUP_STATUS_CACHE.clear()
        _SETUP_STATUS_INFLIGHT.clear()
        asyncio.run(close_engine())


@pytest.fixture()
def client(_setup_auth):
    from app.gateway.app import create_app
    from app.gateway.auth.config import AuthConfig, set_auth_config

    set_auth_config(AuthConfig(jwt_secret=_TEST_SECRET))
    app = create_app()
    # Do NOT use TestClient as a context manager — that would trigger the
    # full lifespan which requires config.yaml. The auth endpoints work
    # without the lifespan (persistence engine is set up by _setup_auth).
    yield TestClient(app)


def _init_payload(**extra):
    """Build a valid /initialize payload."""
    return {
        "email": "admin@example.com",
        "password": "Str0ng!Pass99",
        "setup_token": _SETUP_TOKEN,
        **extra,
    }


# ── Happy path ────────────────────────────────────────────────────────────


def test_initialize_creates_admin_and_sets_cookie(client):
    """POST /initialize when no admin exists → 201, session cookie set."""
    resp = client.post("/api/v1/auth/initialize", json=_init_payload())
    assert resp.status_code == 201
    data = resp.json()
    assert data["email"] == "admin@example.com"
    assert data["system_role"] == "admin"
    assert "access_token" in resp.cookies


def test_initialize_needs_setup_false(client):
    """Newly created admin via /initialize has needs_setup=False."""
    client.post("/api/v1/auth/initialize", json=_init_payload())
    me = client.get("/api/v1/auth/me")
    assert me.status_code == 200
    assert me.json()["needs_setup"] is False


# ── Rejection when already initialized ───────────────────────────────────


def test_initialize_rejected_when_admin_exists(client):
    """Second call to /initialize after admin exists → 409 system_already_initialized."""
    client.post("/api/v1/auth/initialize", json=_init_payload())
    resp2 = client.post(
        "/api/v1/auth/initialize",
        json={**_init_payload(), "email": "other@example.com"},
    )
    assert resp2.status_code == 409
    body = resp2.json()
    assert body["detail"]["code"] == "system_already_initialized"


def test_initialize_register_does_not_block_initialization(client):
    """/register creating a user before /initialize doesn't block admin creation."""
    # Register a regular user first
    client.post("/api/v1/auth/register", json={"email": "regular@example.com", "password": "Tr0ub4dor3a"})
    # /initialize should still succeed (checks admin_count, not total user_count)
    resp = client.post("/api/v1/auth/initialize", json=_init_payload())
    assert resp.status_code == 201
    assert resp.json()["system_role"] == "admin"


def test_initialize_existing_regular_user_email_reports_email_conflict(client):
    """With no admin, reusing a regular user's email is an email conflict, not initialized."""
    client.post("/api/v1/auth/register", json={"email": "regular@example.com", "password": "Tr0ub4dor3a"})

    resp = client.post(
        "/api/v1/auth/initialize",
        json={**_init_payload(), "email": "regular@example.com"},
    )

    assert resp.status_code == 400
    body = resp.json()
    assert body["detail"]["code"] == "email_already_exists"
    assert client.get("/api/v1/auth/setup-status").json()["needs_setup"] is True


# ── Endpoint is public (no cookie required) ───────────────────────────────


def test_initialize_accessible_without_cookie(client):
    """No access_token cookie needed for /initialize."""
    resp = client.post(
        "/api/v1/auth/initialize",
        json=_init_payload(),
        cookies={},
    )
    assert resp.status_code == 201


# ── Password validation ───────────────────────────────────────────────────


def test_initialize_rejects_short_password(client):
    """Password shorter than 8 chars → 422."""
    resp = client.post(
        "/api/v1/auth/initialize",
        json={**_init_payload(), "password": "short"},
    )
    assert resp.status_code == 422


def test_initialize_rejects_common_password(client):
    """Common password → 422."""
    resp = client.post(
        "/api/v1/auth/initialize",
        json={**_init_payload(), "password": "password123"},
    )
    assert resp.status_code == 422


# ── setup-status reflects initialization ─────────────────────────────────


def test_setup_status_before_initialization(client):
    """setup-status returns needs_setup=True before /initialize is called."""
    resp = client.get("/api/v1/auth/setup-status")
    assert resp.status_code == 200
    assert resp.json()["needs_setup"] is True


def test_setup_status_after_initialization(client):
    """setup-status returns needs_setup=False after /initialize succeeds."""
    client.post("/api/v1/auth/initialize", json=_init_payload())
    resp = client.get("/api/v1/auth/setup-status")
    assert resp.status_code == 200
    assert resp.json()["needs_setup"] is False


def test_setup_status_true_when_only_regular_user_exists(client):
    """setup-status returns needs_setup=True even when regular users exist (no admin)."""
    client.post("/api/v1/auth/register", json={"email": "regular@example.com", "password": "Tr0ub4dor3a"})
    resp = client.get("/api/v1/auth/setup-status")
    assert resp.status_code == 200
    assert resp.json()["needs_setup"] is True


def test_setup_status_returns_cached_result_on_rapid_calls(client):
    """Rapid /setup-status calls return the cached result (200) instead of 429."""
    client.post("/api/v1/auth/initialize", json=_init_payload())

    # First call succeeds and computes the result.
    resp1 = client.get("/api/v1/auth/setup-status")
    assert resp1.status_code == 200

    # Immediate second call returns cached result, not 429.
    resp2 = client.get("/api/v1/auth/setup-status")
    assert resp2.status_code == 200
    assert resp2.json() == resp1.json()
    assert resp2.json()["needs_setup"] is False


def test_setup_status_does_not_return_stale_true_after_initialize(client):
    """A pre-initialize setup-status response should not stay cached as True."""
    before = client.get("/api/v1/auth/setup-status")
    assert before.status_code == 200
    assert before.json()["needs_setup"] is True

    init = client.post("/api/v1/auth/initialize", json=_init_payload())
    assert init.status_code == 201

    after = client.get("/api/v1/auth/setup-status")
    assert after.status_code == 200
    assert after.json()["needs_setup"] is False


@pytest.mark.asyncio
async def test_setup_status_single_flight_per_ip(monkeypatch):
    """Concurrent requests from same IP share one in-flight DB query."""
    from starlette.requests import Request

    from app.gateway.routers.auth import (
        _SETUP_STATUS_CACHE,
        _SETUP_STATUS_INFLIGHT,
        setup_status,
    )

    class _Marker:
        def __init__(self):
            self.calls = 0

        async def is_initialized(self):
            self.calls += 1
            await asyncio.sleep(0.05)
            return False

    marker = _Marker()
    monkeypatch.setattr("app.gateway.routers.auth.is_initialized", marker.is_initialized)
    _SETUP_STATUS_CACHE.clear()
    _SETUP_STATUS_INFLIGHT.clear()

    def _request() -> Request:
        return Request(
            {
                "type": "http",
                "method": "GET",
                "path": "/api/v1/auth/setup-status",
                "headers": [],
                "client": ("127.0.0.1", 12345),
            }
        )

    results = await asyncio.gather(
        setup_status(_request()),
        setup_status(_request()),
        setup_status(_request()),
    )

    assert all(result["needs_setup"] is True for result in results)
    assert marker.calls == 1


@pytest.mark.asyncio
async def test_concurrent_initialize_creates_only_one_admin(_setup_auth):
    """Two first-boot requests arriving together must not both become admins."""
    import httpx

    from app.gateway.app import create_app
    from app.gateway.deps import get_local_provider

    app = create_app()
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://setup.local") as http:
        first, second = await asyncio.gather(
            http.post("/api/v1/auth/initialize", json=_init_payload(email="operator@example.com")),
            http.post("/api/v1/auth/initialize", json=_init_payload(email="attacker@example.com")),
        )

    assert sorted([first.status_code, second.status_code]) == [201, 409]
    assert await get_local_provider().count_admin_users() == 1


@pytest.mark.asyncio
async def test_create_first_admin_claim_is_atomic(_setup_auth):
    """The storage claim itself is the guard: only one concurrent caller wins."""
    from app.gateway.auth.models import User
    from app.gateway.auth.repositories.sqlite import SQLiteUserRepository
    from deerflow.persistence.engine import get_session_factory

    repo = SQLiteUserRepository(get_session_factory())

    def _admin(email: str) -> User:
        return User(email=email, password_hash="hash", system_role="admin", needs_setup=False)

    winner, loser = await asyncio.gather(
        repo.create_first_admin(_admin("operator@example.com")),
        repo.create_first_admin(_admin("attacker@example.com")),
    )

    created = [result for result in (winner, loser) if result is not None]
    assert len(created) == 1, "exactly one caller may claim the first admin"
    assert await repo.count_admin_users() == 1


@pytest.mark.asyncio
async def test_create_first_admin_declines_once_an_admin_exists(_setup_auth):
    from app.gateway.auth.models import User
    from app.gateway.auth.repositories.sqlite import SQLiteUserRepository
    from deerflow.persistence.engine import get_session_factory

    repo = SQLiteUserRepository(get_session_factory())
    await repo.create_user(User(email="first@example.com", password_hash="hash", system_role="admin", needs_setup=False))

    result = await repo.create_first_admin(User(email="second@example.com", password_hash="hash", system_role="admin", needs_setup=False))

    assert result is None
    assert await repo.count_admin_users() == 1


@pytest.mark.asyncio
async def test_create_first_admin_reports_a_taken_email(_setup_auth):
    """A regular account already holding the address is still an email conflict."""
    from app.gateway.auth.models import User
    from app.gateway.auth.repositories.sqlite import SQLiteUserRepository
    from deerflow.persistence.engine import get_session_factory

    repo = SQLiteUserRepository(get_session_factory())
    await repo.create_user(User(email="taken@example.com", password_hash="hash", system_role="user", needs_setup=False))

    with pytest.raises(ValueError, match="Email already registered"):
        await repo.create_first_admin(User(email="taken@example.com", password_hash="hash", system_role="admin", needs_setup=False))

    assert await repo.count_admin_users() == 0


@pytest.mark.asyncio
async def test_create_first_admin_refuses_a_dialect_it_cannot_serialize():
    """A new backend must fail loudly rather than fall back to check-then-act."""
    from types import SimpleNamespace

    from app.gateway.auth.repositories.sqlite import SQLiteUserRepository

    class _UnknownDialectSession:
        def get_bind(self):
            return SimpleNamespace(dialect=SimpleNamespace(name="mysql"))

    with pytest.raises(RuntimeError, match="serializ"):
        await SQLiteUserRepository._serialize_first_admin_claim(_UnknownDialectSession())


# ── Setup token ──────────────────────────────────────────────────────────
#
# The endpoint is unauthenticated by necessity, so it must not be
# first-come-first-served: without the host-minted token, whoever reaches a
# fresh deployment's port before the operator owns the installation.


def test_initialize_refuses_a_missing_setup_token(client):
    """The field is required: no token, no admin."""
    resp = client.post("/api/v1/auth/initialize", json={"email": "admin@example.com", "password": "Str0ng!Pass99"})

    assert resp.status_code == 422


def test_initialize_refuses_a_wrong_setup_token(client):
    resp = client.post("/api/v1/auth/initialize", json=_init_payload(setup_token="not-the-token"))

    assert resp.status_code == 403
    assert resp.json()["detail"]["code"] == "setup_token_invalid"


def test_a_wrong_token_does_not_create_the_admin(client):
    """The rejection must leave the slot open, not half-claim it."""
    client.post("/api/v1/auth/initialize", json=_init_payload(setup_token="not-the-token"))

    assert client.post("/api/v1/auth/initialize", json=_init_payload()).status_code == 201


def test_initialize_is_still_gated_by_the_admin_count(client):
    """A valid token does not re-open an initialized deployment."""
    assert client.post("/api/v1/auth/initialize", json=_init_payload()).status_code == 201

    again = client.post("/api/v1/auth/initialize", json=_init_payload(email="other@example.com"))

    assert again.status_code == 409
    assert again.json()["detail"]["code"] == "system_already_initialized"


def test_minted_token_is_private_and_spent_after_initialization(client, tmp_path, monkeypatch):
    """The whole file lifecycle: minted 0600, readable, then removed.

    A restored or copied database must not stay claimable with a token someone
    read months ago, so a spent token is deleted rather than left behind.
    """
    from app.gateway.auth import setup_token

    monkeypatch.delenv(setup_token.SETUP_TOKEN_ENV, raising=False)
    token_file = tmp_path / "setup_token.txt"
    monkeypatch.setattr(setup_token, "_token_path", lambda: token_file)

    # A wrong attempt is enough to mint one — the operator must have something
    # to read even after mistyping their first try.
    assert client.post("/api/v1/auth/initialize", json=_init_payload(setup_token="wrong")).status_code == 403
    assert token_file.exists()
    if os.name != "nt":
        # NTFS cannot represent POSIX modes; the 0600 open flag is the
        # portable half of the contract and is what the file is created with.
        assert stat.S_IMODE(token_file.stat().st_mode) == 0o600
    minted = token_file.read_text(encoding="utf-8").strip()
    assert len(minted) >= 32

    resp = client.post("/api/v1/auth/initialize", json=_init_payload(setup_token=minted))

    assert resp.status_code == 201
    assert not token_file.exists(), "a spent token must not survive"


# ── Host-side recovery (reset_admin --create) ────────────────────────────
#
# Once an admin exists, web setup is closed. A database that lost its
# administrators is therefore only recoverable from a shell on the host, which
# is the authority the CLI assumes.


@pytest.mark.asyncio
async def test_reset_admin_create_registers_the_missing_admin(tmp_path, monkeypatch):
    from types import SimpleNamespace

    from app.gateway.auth import credential_file, reset_admin
    from app.gateway.auth.repositories.sqlite import SQLiteUserRepository
    from deerflow.persistence.engine import get_session_factory

    monkeypatch.setattr(credential_file, "get_paths", lambda: SimpleNamespace(base_dir=tmp_path))
    repo = SQLiteUserRepository(get_session_factory())

    assert await reset_admin._create_admin(repo, "recover@example.com") == 0
    assert await repo.count_admin_users() == 1
    created = await repo.get_user_by_email("recover@example.com")
    assert created is not None and created.system_role == "admin"
    assert created.needs_setup is True, "the operator sets the real password on first login"

    credentials = (tmp_path / "admin_initial_credentials.txt").read_text(encoding="utf-8")
    assert "recover@example.com" in credentials
    assert "password:" in credentials


@pytest.mark.asyncio
async def test_reset_admin_create_refuses_an_initialized_deployment(tmp_path, monkeypatch):
    """A second administrator must not be mintable from the CLI's recovery door."""
    from types import SimpleNamespace

    from app.gateway.auth import credential_file, reset_admin
    from app.gateway.auth.repositories.sqlite import SQLiteUserRepository
    from deerflow.persistence.engine import get_session_factory

    monkeypatch.setattr(credential_file, "get_paths", lambda: SimpleNamespace(base_dir=tmp_path))
    repo = SQLiteUserRepository(get_session_factory())
    assert await reset_admin._create_admin(repo, "first@example.com") == 0

    assert await reset_admin._create_admin(repo, "second@example.com") == 1
    assert await repo.count_admin_users() == 1


@pytest.mark.asyncio
async def test_reset_admin_reenables_a_disabled_admin(tmp_path, monkeypatch):
    """A fresh password for a suspended account would still leave the operator out."""
    from types import SimpleNamespace

    from app.gateway.auth import credential_file, reset_admin
    from app.gateway.auth.repositories.sqlite import SQLiteUserRepository
    from deerflow.persistence.engine import get_session_factory

    monkeypatch.setattr(credential_file, "get_paths", lambda: SimpleNamespace(base_dir=tmp_path))
    repo = SQLiteUserRepository(get_session_factory())
    await reset_admin._create_admin(repo, "active@example.com")
    # A second admin cannot come from --create (that door only opens when none
    # exists), so seed it the way the console does.
    from app.gateway.auth.models import User

    await repo.create_user(User(email="suspended@example.com", password_hash="hash", system_role="admin", needs_setup=False))
    suspended = await repo.get_user_by_email("suspended@example.com")
    # Legal while another admin is still active; the guard only protects the last one.
    await repo.set_disabled(str(suspended.id), True)

    assert await reset_admin._reset_admin(repo, suspended) == 0

    after = await repo.get_user_by_email("suspended@example.com")
    assert after.disabled is False
    assert after.needs_setup is True


# ── Persisted initialization marker (one-way closure of web setup) ────────
#
# "This deployment has been initialized" is a historical fact. Deriving it from
# count_admin_users() made it reversible: remove the last admin row and the
# unauthenticated setup endpoint re-armed, leaving only the token in its way.


async def _delete_every_admin_row() -> None:
    """Remove all admin rows the way a hand edit, restore or bug would."""
    from sqlalchemy import delete

    from deerflow.persistence.engine import get_session_factory
    from deerflow.persistence.user.model import UserRow

    async with get_session_factory()() as session:
        await session.execute(delete(UserRow).where(UserRow.system_role == "admin"))
        await session.commit()


async def _initialization_flag() -> str | None:
    from sqlalchemy import select

    from app.gateway.auth.system_state import INITIALIZED_KEY
    from deerflow.persistence.engine import get_session_factory
    from deerflow.persistence.system_state.model import SystemStateRow

    async with get_session_factory()() as session:
        return await session.scalar(select(SystemStateRow.value).where(SystemStateRow.key == INITIALIZED_KEY))


def _http_client():
    import httpx

    from app.gateway.app import create_app

    return httpx.AsyncClient(transport=httpx.ASGITransport(app=create_app()), base_url="http://setup.local")


@pytest.mark.asyncio
async def test_initialize_persists_the_initialization_marker():
    """The flag commits with the admin row, not on a later boot."""
    async with _http_client() as http:
        assert (await http.post("/api/v1/auth/initialize", json=_init_payload())).status_code == 201

    assert await _initialization_flag() == "1"


@pytest.mark.asyncio
async def test_setup_stays_closed_after_every_admin_is_removed():
    """Zero admins is not a fresh install: setup must not reopen."""
    async with _http_client() as http:
        assert (await http.post("/api/v1/auth/initialize", json=_init_payload())).status_code == 201
        await _delete_every_admin_row()

        assert (await http.get("/api/v1/auth/setup-status")).json()["needs_setup"] is False

        # A correct setup token does not re-arm the endpoint either.
        again = await http.post("/api/v1/auth/initialize", json=_init_payload(email="second@example.com"))
    assert again.status_code == 409
    assert again.json()["detail"]["code"] == "system_already_initialized"


@pytest.mark.asyncio
async def test_reading_setup_status_keeps_the_marker_after_admins_are_gone():
    """Reading setup-status must not clear or rewrite the marker it reports."""
    async with _http_client() as http:
        assert (await http.post("/api/v1/auth/initialize", json=_init_payload())).status_code == 201
        await _delete_every_admin_row()

        await http.get("/api/v1/auth/setup-status")

    assert await _initialization_flag() == "1"


@pytest.mark.asyncio
async def test_legacy_database_with_an_admin_is_healed_on_first_read():
    """A database predating the flag: an admin exists, so setup is already done.

    Seeding an admin through the console path writes no marker; the read heals
    it once using the admin count, and from then on the flag is authoritative.
    """
    from app.gateway.auth.models import User
    from app.gateway.auth.repositories.sqlite import SQLiteUserRepository
    from deerflow.persistence.engine import get_session_factory

    repo = SQLiteUserRepository(get_session_factory())
    await repo.create_user(User(email="legacy@example.com", password_hash="hash", system_role="admin", needs_setup=False))
    assert await _initialization_flag() is None

    async with _http_client() as http:
        assert (await http.get("/api/v1/auth/setup-status")).json()["needs_setup"] is False
        assert await _initialization_flag() == "1"

        await _delete_every_admin_row()
        assert (await http.get("/api/v1/auth/setup-status")).json()["needs_setup"] is False


@pytest.mark.asyncio
async def test_cli_create_recovers_an_initialized_deployment_without_admins(tmp_path, monkeypatch):
    """With the web door shut for good, the host CLI is the recovery path."""
    from types import SimpleNamespace

    from sqlalchemy import delete

    from app.gateway.auth import credential_file, reset_admin
    from app.gateway.auth.repositories.sqlite import SQLiteUserRepository
    from app.gateway.auth.system_state import is_initialized
    from app.gateway.deps import get_local_provider
    from deerflow.persistence.engine import get_session_factory
    from deerflow.persistence.user.model import UserRow

    monkeypatch.setattr(credential_file, "get_paths", lambda: SimpleNamespace(base_dir=tmp_path))
    provider = get_local_provider()
    assert await provider.create_first_admin("gone@example.com", "Str0ng!Pass99") is not None
    assert await is_initialized() is True

    sf = get_session_factory()
    async with sf() as session:
        await session.execute(delete(UserRow).where(UserRow.system_role == "admin"))
        await session.commit()
    assert await provider.count_admin_users() == 0
    assert await is_initialized() is True, "the marker must survive the rows it describes"

    repo = SQLiteUserRepository(sf)
    assert await reset_admin._create_admin(repo, "recovered@example.com") == 0

    recovered = await repo.get_user_by_email("recovered@example.com")
    assert recovered is not None and recovered.system_role == "admin"
    assert (tmp_path / "admin_initial_credentials.txt").exists()
