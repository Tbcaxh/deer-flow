"""Router tests for administrator publication of team-shared skills.

Phase 1 of the team tier: an administrator snapshots one of their own custom
skills into ``{base_dir}/skills/managed/`` and every user then sees it as a
public skill with ``origin="managed"``. These tests pin the four boundaries the
feature depends on:

1. Only an administrator can publish, and only their own custom tree is a
   source of truth for the snapshot.
2. A published package is read-only to everyone: users cannot edit or delete it,
   and its enable state is the shared one.
3. Republishing needs ``overwrite``; a release-bundled name is never taken over.
4. Withdrawing removes the managed package and nothing else.
"""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
from _router_auth_helpers import make_authed_test_app
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.gateway.auth.models import User
from app.gateway.deps import get_config
from app.gateway.routers import skills as skills_router
from deerflow.config.authorization_config import AuthorizationConfig
from deerflow.config.paths import Paths
from deerflow.runtime.user_context import get_effective_user_id
from deerflow.skills.security_static_scanner import StaticScanBlockedError
from deerflow.skills.storage.user_scoped_skill_storage import UserScopedSkillStorage


def _admin() -> User:
    return User(email="admin@example.com", password_hash="x", system_role="admin", id=uuid4())


def _member() -> User:
    return User(email="member@example.com", password_hash="x", system_role="user", id=uuid4())


def _skill_markdown(name: str, description: str = "Team skill") -> str:
    return f"---\nname: {name}\ndescription: {description}\n---\n\n# {name}\n"


def _write_custom_skill(base_dir: Path, user_id: str, name: str, *, body: str | None = None) -> Path:
    skill_dir = base_dir / "users" / user_id / "skills" / "custom" / name
    skill_dir.mkdir(parents=True)
    (skill_dir / "SKILL.md").write_text(_skill_markdown(name) if body is None else body, encoding="utf-8")
    (skill_dir / "references").mkdir()
    (skill_dir / "references" / "guide.md").write_text("# Guide\n", encoding="utf-8")
    return skill_dir


@pytest.fixture
def publish_env(monkeypatch, tmp_path):
    """Isolate paths, the skill storage and every side effect of a publication."""
    skills_root = tmp_path / "skills"
    (skills_root / "public").mkdir(parents=True)
    paths = Paths(base_dir=tmp_path)
    monkeypatch.setattr("deerflow.config.paths.get_paths", lambda: paths)
    monkeypatch.setattr("deerflow.config.paths._paths", None)

    def _storage_for_config(_config) -> UserScopedSkillStorage:
        return UserScopedSkillStorage(get_effective_user_id(), host_path=str(skills_root))

    monkeypatch.setattr(skills_router, "_get_user_skill_storage", _storage_for_config)
    # Publishing resets every user's prompt cache and publishes a shared marker;
    # both are cross-process concerns exercised by their own suites.
    monkeypatch.setattr(skills_router, "clear_skills_system_prompt_cache", lambda: None)
    monkeypatch.setattr(skills_router, "publish_skills_cache_reset", lambda user_id=None: None)

    config = SimpleNamespace(
        skills=SimpleNamespace(
            get_skills_path=lambda: skills_root,
            container_path="/mnt/skills",
            use="deerflow.skills.storage.local_skill_storage:LocalSkillStorage",
        ),
        skill_evolution=SimpleNamespace(enabled=True, moderation_model_name=None),
        authorization=AuthorizationConfig(enabled=False),
    )
    return SimpleNamespace(root=tmp_path, skills_root=skills_root, config=config)


def _app(env, user: User) -> FastAPI:
    app = make_authed_test_app(user_factory=lambda: user, bind_current_user=True)
    app.state.config = env.config
    app.dependency_overrides[get_config] = lambda: env.config
    app.include_router(skills_router.router)
    return app


def test_admin_publishes_own_custom_skill_visible_to_every_user(publish_env):
    admin = _admin()
    _write_custom_skill(publish_env.root, str(admin.id), "team-helper")

    with TestClient(_app(publish_env, admin)) as client:
        response = client.post("/api/skills/team-helper/publish", json={})

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["success"] is True
    assert body["published_by"] == str(admin.id)
    assert body["overwritten"] is False

    managed = publish_env.root / "skills" / "managed" / "team-helper"
    assert (managed / "SKILL.md").exists()
    assert (managed / "references" / "guide.md").exists()

    # A different user's listing carries the published package as a public skill
    # whose origin names the publisher.
    member = _member()
    with TestClient(_app(publish_env, member)) as client:
        listing = client.get("/api/skills")

    assert listing.status_code == 200, listing.text
    published = next(skill for skill in listing.json()["skills"] if skill["name"] == "team-helper")
    assert published["category"] == "public"
    assert published["origin"] == "managed"
    assert published["editable"] is False
    assert published["published_by"] == str(admin.id)


def test_publish_only_accepts_the_callers_own_custom_skill(publish_env):
    """Another user's custom package is not a publishable source."""
    admin = _admin()
    member = _member()
    _write_custom_skill(publish_env.root, str(member.id), "member-only")

    with TestClient(_app(publish_env, admin)) as client:
        response = client.post("/api/skills/member-only/publish", json={})

    assert response.status_code == 404, response.text
    assert "own custom skills" in response.json()["detail"]
    assert not (publish_env.root / "skills" / "managed").exists()


def test_republishing_requires_overwrite_and_replaces_the_snapshot(publish_env):
    admin = _admin()
    skill_dir = _write_custom_skill(publish_env.root, str(admin.id), "team-helper")

    with TestClient(_app(publish_env, admin)) as client:
        first = client.post("/api/skills/team-helper/publish", json={})
        conflict = client.post("/api/skills/team-helper/publish", json={})

        # The publisher's own copy keeps evolving; only an explicit overwrite
        # moves the published snapshot forward.
        (skill_dir / "SKILL.md").write_text(_skill_markdown("team-helper", "Second revision"), encoding="utf-8")
        replaced = client.post("/api/skills/team-helper/publish", json={"overwrite": True})

    assert first.status_code == 200, first.text
    assert conflict.status_code == 409, conflict.text
    assert replaced.status_code == 200, replaced.text
    assert replaced.json()["overwritten"] is True
    managed_md = (publish_env.root / "skills" / "managed" / "team-helper" / "SKILL.md").read_text(encoding="utf-8")
    assert "Second revision" in managed_md


def test_publishing_a_release_builtin_name_is_a_conflict(publish_env):
    """The release tree is searched first, so a managed copy would be invisible."""
    admin = _admin()
    builtin = publish_env.skills_root / "public" / "chart-visualization"
    builtin.mkdir()
    (builtin / "SKILL.md").write_text(_skill_markdown("chart-visualization"), encoding="utf-8")
    _write_custom_skill(publish_env.root, str(admin.id), "chart-visualization")

    with TestClient(_app(publish_env, admin)) as client:
        response = client.post("/api/skills/chart-visualization/publish", json={})

    assert response.status_code == 409, response.text
    assert "built-in" in response.json()["detail"]


def test_publish_is_blocked_by_static_scan_findings(publish_env, monkeypatch):
    admin = _admin()
    _write_custom_skill(publish_env.root, str(admin.id), "risky-helper")

    def _blocked(*_args, **_kwargs):
        raise StaticScanBlockedError([{"rule": "curl-pipe-shell", "file": "SKILL.md", "severity": "blocker"}], skill_name="risky-helper")

    monkeypatch.setattr(skills_router, "enforce_static_scan", _blocked)

    with TestClient(_app(publish_env, admin)) as client:
        response = client.post("/api/skills/risky-helper/publish", json={})

    assert response.status_code == 400, response.text
    assert response.json()["detail"]["skill_name"] == "risky-helper"
    assert not (publish_env.root / "skills" / "managed" / "risky-helper").exists()


def test_published_skill_is_read_only_for_users(publish_env):
    """Users can neither delete nor toggle a team-shared skill themselves."""
    admin = _admin()
    member = _member()
    _write_custom_skill(publish_env.root, str(admin.id), "team-helper")

    with TestClient(_app(publish_env, admin)) as client:
        assert client.post("/api/skills/team-helper/publish", json={}).status_code == 200

    with TestClient(_app(publish_env, member)) as client:
        delete = client.delete("/api/skills/custom/team-helper")
        toggle = client.put("/api/skills/team-helper", json={"enabled": False})

    assert delete.status_code == 400, delete.text
    assert "team-shared" in delete.json()["detail"]
    # Enable state for a shared public skill lives in extensions_config.json.
    assert toggle.status_code == 403, toggle.text


def test_unpublish_removes_only_the_managed_package(publish_env):
    admin = _admin()
    _write_custom_skill(publish_env.root, str(admin.id), "team-helper")

    with TestClient(_app(publish_env, admin)) as client:
        assert client.post("/api/skills/team-helper/publish", json={}).status_code == 200
        response = client.delete("/api/skills/team-helper/publish")
        second = client.delete("/api/skills/team-helper/publish")

    assert response.status_code == 200, response.text
    assert response.json() == {"success": True}
    assert second.status_code == 404, second.text
    assert not (publish_env.root / "skills" / "managed" / "team-helper").exists()
    # The publisher keeps their own copy, and re-publishing stays available.
    assert (publish_env.root / "users" / str(admin.id) / "skills" / "custom" / "team-helper" / "SKILL.md").exists()
