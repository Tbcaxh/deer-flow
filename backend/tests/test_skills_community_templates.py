"""The community template catalog and its listing endpoint.

The catalog ships prompts, so the invariants that matter are the ones a typo
would silently break: a slot that no longer appears in its prompt selects
nothing in the composer, and a duplicated id or skill name makes the "already
added" match lie.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from _router_auth_helpers import make_authed_test_app
from fastapi.testclient import TestClient

from app.gateway.deps import get_config
from app.gateway.routers import skills as skills_router
from deerflow.skills.community_templates import get_skill_template, list_skill_templates


def _make_test_app(config: SimpleNamespace) -> object:
    app = make_authed_test_app()
    app.state.config = config
    app.dependency_overrides[get_config] = lambda: config
    app.include_router(skills_router.router)
    return app


@pytest.fixture
def config() -> SimpleNamespace:
    return SimpleNamespace()


def test_catalog_ids_and_skill_names_are_unique() -> None:
    templates = list_skill_templates()

    assert len({template["id"] for template in templates}) == len(templates)
    assert len({template["skill_name"] for template in templates}) == len(templates)


def test_every_slot_is_a_substring_of_its_prompt() -> None:
    for template in list_skill_templates():
        assert template["slot"] in template["prompt"], template["id"]


def test_every_prompt_delegates_to_skill_creator() -> None:
    # A prompt that never names skill-creator frequently yields a chat reply
    # instead of a written skill, which is the failure this catalog exists to
    # avoid.
    for template in list_skill_templates():
        assert "skill-creator" in template["prompt"], template["id"]


def test_prompts_name_the_declared_skill_and_require_frontmatter() -> None:
    for template in list_skill_templates():
        assert template["skill_name"] in template["prompt"], template["id"]
        assert "frontmatter" in template["prompt"], template["id"]


def test_catalog_returns_a_copy_so_callers_cannot_edit_it() -> None:
    first = list_skill_templates()
    first[0]["name"] = "mutated"

    assert list_skill_templates()[0]["name"] != "mutated"


def test_lookup_by_unknown_id_returns_none() -> None:
    assert get_skill_template("does-not-exist") is None
    assert get_skill_template("weekly-report") is not None


def test_endpoint_marks_installed_templates(config: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        skills_router,
        "_load_user_skills",
        lambda _config: [SimpleNamespace(name="weekly-report")],
    )
    app = _make_test_app(config)

    with TestClient(app) as client:
        response = client.get("/api/skills/community/templates")

    assert response.status_code == 200
    templates = {item["id"]: item for item in response.json()["templates"]}
    assert templates["weekly-report"]["installed"] is True
    assert templates["meeting-notes"]["installed"] is False
    assert templates["weekly-report"]["slot"] in templates["weekly-report"]["prompt"]


def test_endpoint_survives_a_failing_installed_probe(config: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    def _boom(_config: object) -> list[object]:
        raise OSError("skill tree unreadable")

    monkeypatch.setattr(skills_router, "_load_user_skills", _boom)
    app = _make_test_app(config)

    with TestClient(app) as client:
        response = client.get("/api/skills/community/templates")

    # The catalog is static content: an unreadable skill tree degrades the
    # installed flag, it does not empty the community tab.
    assert response.status_code == 200
    assert all(item["installed"] is False for item in response.json()["templates"])
