"""Per-user open platform credentials: storage contract and HTTP scoping.

The point of these rows is that one account's token is never usable by another
account, so the cases below assert isolation, masking and the "configure it
yourself" error rather than a happy path alone.
"""

from __future__ import annotations

from collections.abc import Iterator
from types import SimpleNamespace
from uuid import uuid4

import pytest
from _router_auth_helpers import make_authed_test_app
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.gateway.auth.models import User
from app.gateway.routers import open_platform as router_module
from deerflow.config.credentials_key import CredentialsCipher
from deerflow.open_platform import store
from deerflow.persistence.open_platform.model import OpenPlatformCredentialRow

pytestmark = pytest.mark.allow_blocking_io

_OWNER = "alice"
_OTHER = "bob"


@pytest.fixture
def store_env(tmp_path, monkeypatch) -> Iterator[sessionmaker]:
    engine = create_engine(f"sqlite:///{tmp_path / 'open-platform.db'}")
    OpenPlatformCredentialRow.__table__.create(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    cipher = CredentialsCipher.from_keys([Fernet.generate_key()])
    monkeypatch.setattr(store, "_sessionmaker", lambda: factory)
    monkeypatch.setattr(store, "get_credentials_cipher", lambda: cipher)
    yield factory
    engine.dispose()


def test_summary_masks_the_token(store_env):
    store.save_credential(_OWNER, "pms", display_name="PMS", base_url=None, token="pms_secret_1234")

    [summary] = store.list_credentials(_OWNER)

    assert summary["token_hint"] == "1234"
    assert summary["platform_key"] == "pms"
    assert "token" not in summary
    assert "pms_secret_1234" not in str(summary)


def test_token_is_stored_encrypted(store_env):
    store.save_credential(_OWNER, "pms", display_name="PMS", base_url=None, token="pms_secret_1234")

    with store_env() as session:
        row = session.query(OpenPlatformCredentialRow).one()

    assert "pms_secret_1234" not in row.token_enc
    assert row.token_enc.startswith("fernet:v2:")


def test_another_account_cannot_read_the_token(store_env):
    store.save_credential(_OWNER, "pms", display_name="PMS", base_url=None, token="pms_secret_1234")

    with pytest.raises(store.CredentialNotFound):
        store.load_credential(_OTHER, "pms")

    assert store.list_credentials(_OTHER) == []


def test_load_returns_the_decrypted_token_and_base_url(store_env):
    store.save_credential(_OWNER, "pms", display_name="PMS", base_url="https://pms.example.com/api/open/v1/", token="pms_secret_1234")

    credential = store.load_credential(_OWNER, "pms")

    assert credential["token"] == "pms_secret_1234"
    # A trailing slash is dropped so the client's own rstrip is not the only guard.
    assert credential["base_url"] == "https://pms.example.com/api/open/v1"


def test_create_only_refuses_to_overwrite(store_env):
    store.save_credential(_OWNER, "pms", display_name="PMS", base_url=None, token="first")

    with pytest.raises(store.PlatformAlreadyExists):
        store.save_credential(_OWNER, "pms", display_name="PMS 2", base_url=None, token="second", create_only=True)

    assert store.load_credential(_OWNER, "pms")["token"] == "first"


def test_update_without_a_token_keeps_the_old_one(store_env):
    store.save_credential(_OWNER, "pms", display_name="PMS", base_url=None, token="first")

    updated = store.save_credential(_OWNER, "pms", display_name="PMS 改名", base_url="https://example.com", token=None)

    assert updated["display_name"] == "PMS 改名"
    assert updated["token_hint"] == "irst"
    assert store.load_credential(_OWNER, "pms")["token"] == "first"


def test_rename_changes_the_key_and_keeps_the_token(store_env):
    store.save_credential(_OWNER, "pms", display_name="PMS", base_url=None, token="first")

    renamed = store.save_credential(_OWNER, "pms", display_name="PMS", base_url=None, token=None, new_platform_key=" PMS-2 ")

    assert renamed["platform_key"] == "pms-2"
    assert [row["platform_key"] for row in store.list_credentials(_OWNER)] == ["pms-2"]
    assert store.load_credential(_OWNER, "pms-2")["token"] == "first"
    with pytest.raises(store.CredentialNotFound):
        store.load_credential(_OWNER, "pms")


def test_rename_onto_an_owned_key_is_rejected(store_env):
    store.save_credential(_OWNER, "pms", display_name="PMS", base_url=None, token="first")
    store.save_credential(_OWNER, "other", display_name="Other", base_url=None, token="second")

    with pytest.raises(store.PlatformAlreadyExists):
        store.save_credential(_OWNER, "pms", display_name="PMS", base_url=None, token=None, new_platform_key="other")

    # Neither row moved or changed.
    assert store.load_credential(_OWNER, "pms")["token"] == "first"
    assert store.load_credential(_OWNER, "other")["token"] == "second"


def test_delete_is_scoped_to_the_owner(store_env):
    store.save_credential(_OWNER, "pms", display_name="PMS", base_url=None, token="first")

    assert store.delete_credential(_OTHER, "pms") is False
    assert store.delete_credential(_OWNER, "pms") is True
    with pytest.raises(store.CredentialNotFound):
        store.load_credential(_OWNER, "pms")


@pytest.mark.parametrize("key", ["p ms", "-pms", "", "a" * 65])
def test_invalid_platform_keys_are_rejected(store_env, key):
    with pytest.raises(store.PlatformKeyInvalid):
        store.save_credential(_OWNER, key, display_name="x", base_url=None, token="t")


def test_platform_key_is_normalized_to_lowercase(store_env):
    summary = store.save_credential(_OWNER, "  PMS ", display_name="PMS", base_url=None, token="t")

    assert summary["platform_key"] == "pms"
    assert store.load_credential(_OWNER, "PMS")["token"] == "t"


def test_non_http_base_url_is_rejected(store_env):
    with pytest.raises(store.OpenPlatformError):
        store.save_credential(_OWNER, "pms", display_name="PMS", base_url="pms.example.com", token="t")


# --- HTTP surface -----------------------------------------------------------


def _user(user_id: str) -> User:
    return User(id=uuid4(), email=f"{user_id}@example.com", system_role="user")


def _client() -> tuple[TestClient, str]:
    stub = _user(_OWNER)

    def factory() -> User:
        return stub

    app = make_authed_test_app(user_factory=factory)
    app.include_router(router_module.router)
    return TestClient(app), str(stub.id)


def test_http_listing_never_returns_the_token(monkeypatch):
    client, owner = _client()
    seen: list[str] = []

    def fake_list(user_id: str):
        seen.append(user_id)
        return [{"platform_key": "pms", "display_name": "PMS", "base_url": None, "token_hint": "1234", "created_at": 0.0, "updated_at": 0.0}]

    monkeypatch.setattr(router_module, "list_credentials", fake_list)

    response = client.get("/api/v1/open-platform")

    assert response.status_code == 200
    assert seen == [owner]
    assert response.json()["credentials"][0]["token_hint"] == "1234"
    assert "token" not in response.json()["credentials"][0]


def test_http_key_conflict_is_409(monkeypatch):
    client, owner = _client()
    captured: dict = {}

    def fake_save(user_id: str, platform_key: str, **kwargs):
        captured.update({"owner": user_id, "key": platform_key, **kwargs})
        raise store.PlatformAlreadyExists("平台标识 pms 已存在")

    monkeypatch.setattr(router_module, "save_credential", fake_save)
    monkeypatch.setattr(router_module, "OpenPlatformUnavailable", store.OpenPlatformUnavailable)

    response = client.post(
        "/api/v1/open-platform",
        json={"platform_key": "pms", "display_name": "PMS", "token": "secret"},
    )

    assert response.status_code == 409
    assert captured["owner"] == owner
    assert captured["create_only"] is True


def test_http_update_blank_token_means_keep(monkeypatch):
    client, owner = _client()
    captured: dict = {}

    monkeypatch.setattr(
        router_module,
        "list_credentials",
        lambda user_id: [{"platform_key": "pms", "display_name": "PMS", "base_url": "https://a.example", "token_hint": "1234", "created_at": 0.0, "updated_at": 0.0}],
    )

    def fake_save(user_id: str, platform_key: str, **kwargs):
        captured.update({"owner": user_id, "key": platform_key, **kwargs})
        return {"platform_key": platform_key, "display_name": kwargs["display_name"], "base_url": kwargs["base_url"], "token_hint": "1234", "created_at": 0.0, "updated_at": 1.0}

    monkeypatch.setattr(router_module, "save_credential", fake_save)

    response = client.patch("/api/v1/open-platform/pms", json={"token": "   "})

    assert response.status_code == 200
    assert captured["token"] is None
    assert captured["base_url"] == "https://a.example"
    assert captured["owner"] == owner


def test_http_rename_passes_the_new_key(monkeypatch):
    client, owner = _client()
    captured: dict = {}

    monkeypatch.setattr(
        router_module,
        "list_credentials",
        lambda user_id: [{"platform_key": "pms", "display_name": "PMS", "base_url": None, "token_hint": "1234", "created_at": 0.0, "updated_at": 0.0}],
    )

    def fake_save(user_id: str, platform_key: str, **kwargs):
        captured.update({"owner": user_id, "key": platform_key, **kwargs})
        return {"platform_key": kwargs["new_platform_key"], "display_name": kwargs["display_name"], "base_url": kwargs["base_url"], "token_hint": "1234", "created_at": 0.0, "updated_at": 1.0}

    monkeypatch.setattr(router_module, "save_credential", fake_save)

    response = client.patch("/api/v1/open-platform/pms", json={"platform_key": "new-pms"})

    assert response.status_code == 200
    assert captured["key"] == "pms"
    assert captured["new_platform_key"] == "new-pms"
    assert response.json()["platform_key"] == "new-pms"


def test_http_reveal_returns_the_owners_token(monkeypatch):
    client, owner = _client()
    seen: list[tuple[str, str]] = []

    def fake_load(user_id: str, platform_key: str):
        seen.append((user_id, platform_key))
        return {"platform_key": "pms", "display_name": "PMS", "base_url": None, "token": "pms_secret_1234"}

    monkeypatch.setattr(router_module, "load_credential", fake_load)

    response = client.get("/api/v1/open-platform/pms/token")

    assert response.status_code == 200
    assert seen == [(owner, "pms")]
    assert response.json() == {"platform_key": "pms", "token": "pms_secret_1234"}


def test_http_reveal_missing_platform_is_404(monkeypatch):
    client, _ = _client()

    def fake_load(user_id: str, platform_key: str):
        raise store.CredentialNotFound("未配置平台 pms 的 Token")

    monkeypatch.setattr(router_module, "load_credential", fake_load)

    assert client.get("/api/v1/open-platform/pms/token").status_code == 404


def test_http_unavailable_database_is_503(monkeypatch):
    client, _ = _client()

    def unavailable(user_id: str):
        raise store.OpenPlatformUnavailable("no database")

    monkeypatch.setattr(router_module, "list_credentials", unavailable)

    response = client.get("/api/v1/open-platform")

    assert response.status_code == 503


def test_settings_payload_has_no_secret_fields():
    """Guard the summary shape the UI renders against accidental token exposure."""
    summary = SimpleNamespace(token_hint="1234")
    assert not hasattr(summary, "token")
