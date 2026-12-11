"""Personal models: one encrypted catalog per account, merged per request.

The shared administrator catalog is covered by ``test_managed_models``; this
suite pins the narrower scope: an account's catalog must never leak into another
account's snapshot, must not be writable at a shared name, and must not let a
user aim the Gateway at its own host.
"""

from uuid import uuid4

import pytest
from _router_auth_helpers import make_authed_test_app
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.gateway.auth.models import User
from app.gateway.routers import personal_models as personal_models_router
from deerflow.config.app_config import AppConfig
from deerflow.config.managed_models import ManagedModel
from deerflow.config.personal_models import (
    PERSONAL_MODEL_NAME_PREFIX,
    PersonalModelStore,
    endpoint_is_public,
    is_personal_model_name,
    merge_personal_models,
)


def personal_profile(**kwargs) -> ManagedModel:
    values = {
        "model": "test-model",
        "base_url": "https://example.com/v1",
        "api_key": "test-secret",
    }
    values.update(kwargs)
    return ManagedModel(**values)


def shared_snapshot(*names: str) -> AppConfig:
    return AppConfig.model_validate(
        {
            "sandbox": {"use": "test"},
            "models": [{"name": name, "model": name, "use": "test"} for name in names],
        }
    )


def stub_user(user_id) -> User:
    return User(email="personal@example.com", password_hash="x", system_role="user", id=user_id)


@pytest.fixture
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("DEER_FLOW_HOME", str(tmp_path))
    return tmp_path


# ── Storage ────────────────────────────────────────────────────────────────


def test_catalogs_are_private_to_one_account(home):
    alice = PersonalModelStore("alice").save(
        personal_profile(),
        expected_revision=None,
        name_prefix=PERSONAL_MODEL_NAME_PREFIX,
    )
    PersonalModelStore("bob").save(
        personal_profile(model="bob-model"),
        expected_revision=None,
        name_prefix=PERSONAL_MODEL_NAME_PREFIX,
    )

    assert alice.name.startswith(PERSONAL_MODEL_NAME_PREFIX)
    assert [item.model for item in PersonalModelStore("alice").list()] == ["test-model"]
    assert [item.model for item in PersonalModelStore("bob").list()] == ["bob-model"]
    assert PersonalModelStore("alice").path != PersonalModelStore("bob").path
    # One key file backs every catalog, but each catalog is still encrypted.
    assert b"test-secret" not in PersonalModelStore("alice").path.read_bytes()


# ── Merge into a request-scoped snapshot ───────────────────────────────────


def test_merge_appends_only_enabled_models(home):
    store = PersonalModelStore("u1")
    enabled = store.save(
        personal_profile(display_name="Mine"),
        expected_revision=None,
        name_prefix=PERSONAL_MODEL_NAME_PREFIX,
    )
    store.save(
        personal_profile(model="off-model", enabled=False),
        expected_revision=None,
        name_prefix=PERSONAL_MODEL_NAME_PREFIX,
    )
    base = shared_snapshot("shared")

    merged = merge_personal_models(base, "u1")

    assert [item.name for item in merged.models] == ["shared", enabled.name]
    assert merged.get_model_config(enabled.name) is not None
    assert merged._personal_model_names == {enabled.name}
    # The caller's snapshot is never mutated: a run that already started keeps
    # exactly what it was given.
    assert [item.name for item in base.models] == ["shared"]
    assert base._personal_model_names == set()


def test_merge_is_empty_for_another_account(home):
    PersonalModelStore("u1").save(
        personal_profile(),
        expected_revision=None,
        name_prefix=PERSONAL_MODEL_NAME_PREFIX,
    )
    base = shared_snapshot("shared")

    assert merge_personal_models(base, "u2") is base
    assert merge_personal_models(base, None) is base


def test_shared_name_wins_a_personal_collision(home):
    # A name that a shared catalog already owns must not be shadowed, because
    # `/api/models` and run admission both key off the name.
    PersonalModelStore("u1").save(
        personal_profile(name="personal-shared"),
        expected_revision=None,
        name_prefix=PERSONAL_MODEL_NAME_PREFIX,
    )
    base = shared_snapshot("personal-shared")

    merged = merge_personal_models(base, "u1")

    assert [item.name for item in merged.models] == ["personal-shared"]
    assert merged._personal_model_names == set()


def test_ownership_is_checked_against_the_callers_own_catalog(home):
    saved = PersonalModelStore("u1").save(
        personal_profile(),
        expected_revision=None,
        name_prefix=PERSONAL_MODEL_NAME_PREFIX,
    )

    assert is_personal_model_name("u1", saved.name) is True
    assert is_personal_model_name("u2", saved.name) is False
    assert is_personal_model_name("u1", "shared") is False


# ── Outbound endpoint policy ───────────────────────────────────────────────


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1:8001/v1",
        "http://localhost/v1",
        "http://169.254.169.254/latest",
        "http://0.0.0.0/v1",
        "http://[::1]:8001/v1",
        "https://metadata.google.internal/v1",
    ],
)
def test_endpoint_policy_refuses_this_host_and_metadata(url):
    assert endpoint_is_public(url) is False


def test_endpoint_policy_allows_a_private_gateway_on_the_network():
    # RFC1918 stays open on purpose: an operator's own OpenAI-compatible
    # gateway routinely lives there, and this deployment's does.
    assert endpoint_is_public("http://172.16.50.9/v1") is True


# ── Router ─────────────────────────────────────────────────────────────────


@pytest.fixture
def catalog_router(monkeypatch):
    monkeypatch.setattr(
        personal_models_router,
        "get_app_config",
        lambda: shared_snapshot("shared"),
    )

    def build(user_id):
        app = make_authed_test_app(user_factory=lambda: stub_user(user_id))
        app.include_router(personal_models_router.router)
        return TestClient(app)

    return build


def test_router_lists_only_the_callers_catalog(home, catalog_router):
    alice, bob = uuid4(), uuid4()
    saved = PersonalModelStore(str(alice)).save(
        personal_profile(),
        expected_revision=None,
        name_prefix=PERSONAL_MODEL_NAME_PREFIX,
    )
    PersonalModelStore(str(bob)).save(
        personal_profile(model="bob-model"),
        expected_revision=None,
        name_prefix=PERSONAL_MODEL_NAME_PREFIX,
    )

    body = catalog_router(alice).get("/api/personal-models").json()

    assert [item["name"] for item in body["models"]] == [saved.name]
    assert body["models"][0]["source"] == "personal"
    assert body["models"][0]["has_api_key"] is True
    assert "api_key" not in body["models"][0]


def test_router_refuses_a_shared_name_and_a_foreign_prefix(home, catalog_router, monkeypatch):
    # The shared catalog owns this name, so a personal record must not be
    # written under it: the merge would drop it and the user would wonder why
    # their model never appears.
    monkeypatch.setattr(
        personal_models_router,
        "get_app_config",
        lambda: shared_snapshot("personal-shared"),
    )
    client = catalog_router(uuid4())

    prefixed = client.put(
        "/api/personal-models",
        json={
            "config": {"name": "not-personal", "model": "m", "base_url": "https://example.com/v1"},
            "expected_revision": None,
        },
    )
    reserved = client.put(
        "/api/personal-models",
        json={
            "config": {"name": "personal-shared", "model": "m", "base_url": "https://example.com/v1"},
            "expected_revision": None,
        },
    )

    assert prefixed.status_code == 422
    assert reserved.status_code == 409


def test_router_refuses_a_local_endpoint_before_saving(home, catalog_router):
    client = catalog_router(uuid4())

    response = client.put(
        "/api/personal-models",
        json={
            "config": {"model": "m", "base_url": "http://127.0.0.1:8001/v1", "api_key": "k"},
            "expected_revision": None,
        },
    )

    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "endpoint_not_allowed"


def test_router_probe_reports_a_missing_key_without_a_call(home, catalog_router):
    # A preset provider requires its own credential; the probe must report that
    # instead of spending a request on a guaranteed failure.
    response = catalog_router(uuid4()).post(
        "/api/personal-models/test",
        json={"config": {"provider": "openai", "model": "gpt-4o"}, "expected_revision": None},
    )

    assert response.json() == {"ok": False, "message": "missing_api_key"}


def test_router_delete_is_scoped_to_the_owner(home, catalog_router):
    alice, bob = uuid4(), uuid4()
    saved = PersonalModelStore(str(alice)).save(
        personal_profile(),
        expected_revision=None,
        name_prefix=PERSONAL_MODEL_NAME_PREFIX,
    )

    assert catalog_router(bob).delete(f"/api/personal-models/{saved.name}").status_code == 404
    assert catalog_router(alice).delete(f"/api/personal-models/{saved.name}").status_code == 200
    assert PersonalModelStore(str(alice)).list() == []


def test_router_requires_a_signer(home):
    app = FastAPI()
    app.include_router(personal_models_router.router)

    assert TestClient(app).get("/api/personal-models").status_code == 401
