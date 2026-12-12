"""Router tests for the skill submission and review queue.

Phase 2 of the team tier: a user asks for one of their own custom skills to be
shared with everyone, an administrator approves or rejects the request, and
only approval publishes anything. These tests pin the four boundaries:

1. Submitting changes nothing for anybody until an administrator approves it.
2. Approval publishes the snapshot that was scanned, not whatever the
   submitter's live copy says now, and refuses a snapshot whose bytes moved.
3. A package with a blocking finding never enters the queue, and an
   administrator's own submission skips the queue but not the scan.
4. The queue is bounded and private: per-user limits apply, and another user's
   submissions are neither listed nor deletable.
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
from deerflow.skills import submissions as skill_submissions
from deerflow.skills.storage.user_scoped_skill_storage import UserScopedSkillStorage


def _admin() -> User:
    return User(email="admin@example.com", password_hash="x", system_role="admin", id=uuid4())


def _member(email: str = "member@example.com") -> User:
    return User(email=email, password_hash="x", system_role="user", id=uuid4())


def _skill_markdown(name: str, description: str = "Team skill") -> str:
    return f"---\nname: {name}\ndescription: {description}\n---\n\n# {name}\n"


def _write_custom_skill(base_dir: Path, user_id: str, name: str, *, body: str | None = None) -> Path:
    skill_dir = base_dir / "users" / user_id / "skills" / "custom" / name
    skill_dir.mkdir(parents=True)
    (skill_dir / "SKILL.md").write_text(_skill_markdown(name) if body is None else body, encoding="utf-8")
    (skill_dir / "notes.md").write_text("# Notes\n", encoding="utf-8")
    return skill_dir


@pytest.fixture
def submission_env(monkeypatch, tmp_path):
    """Isolate paths, the skill storage and the cross-process cache resets."""
    skills_root = tmp_path / "skills"
    (skills_root / "public").mkdir(parents=True)
    paths = Paths(base_dir=tmp_path)
    monkeypatch.setattr("deerflow.config.paths.get_paths", lambda: paths)
    monkeypatch.setattr("deerflow.config.paths._paths", None)

    def _storage_for_config(_config) -> UserScopedSkillStorage:
        return UserScopedSkillStorage(get_effective_user_id(), host_path=str(skills_root))

    monkeypatch.setattr(skills_router, "_get_user_skill_storage", _storage_for_config)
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


def _submit(env, user: User, name: str, *, note: str | None = None):
    with TestClient(_app(env, user)) as client:
        return client.post(f"/api/skills/{name}/submissions", json={"note": note} if note else None)


def _submissions(env, user: User):
    with TestClient(_app(env, user)) as client:
        response = client.get("/api/skills/submissions")
    assert response.status_code == 200, response.text
    return response.json()["submissions"]


def test_member_submission_is_private_until_approved(submission_env):
    member = _member()
    _write_custom_skill(submission_env.root, str(member.id), "team-helper")

    response = _submit(submission_env, member, "team-helper", note="for everyone")

    assert response.status_code == 202, response.text
    body = response.json()
    assert body["status"] == "pending"
    assert body["skill_name"] == "team-helper"
    assert body["note"] == "for everyone"
    assert body["review"]["blockers"] == 0
    assert not (submission_env.root / "skills" / "managed").exists()

    # Nobody else sees anything: the snapshot is not in the catalog.
    other = _member("other@example.com")
    with TestClient(_app(submission_env, other)) as client:
        listing = client.get("/api/skills")
    assert listing.status_code == 200, listing.text
    assert "team-helper" not in {skill["name"] for skill in listing.json()["skills"]}

    # The submitter sees the entry; a different user does not.
    assert [item["id"] for item in _submissions(submission_env, member)] == [body["id"]]
    assert _submissions(submission_env, other) == []


def test_admin_approval_publishes_the_scanned_snapshot(submission_env):
    admin = _admin()
    member = _member()
    skill_dir = _write_custom_skill(submission_env.root, str(member.id), "team-helper")
    submission_id = _submit(submission_env, member, "team-helper").json()["id"]

    # The submitter keeps editing their own copy while the review is open. The
    # approved package must be the version that was scanned.
    (skill_dir / "SKILL.md").write_text(_skill_markdown("team-helper", "Edited later"), encoding="utf-8")

    with TestClient(_app(submission_env, admin)) as client:
        response = client.post(f"/api/skills/submissions/{submission_id}/approve", json={})

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "approved"
    assert body["decided_by"] == str(admin.id)

    managed_md = (submission_env.root / "skills" / "managed" / "team-helper" / "SKILL.md").read_text(encoding="utf-8")
    assert "Edited later" not in managed_md
    assert (submission_env.root / "skills" / "managed" / "team-helper" / "notes.md").exists()

    # A third user sees the approved package as a team skill; the submitter
    # still sees their own custom copy, which legitimately shadows it.
    other = _member("other@example.com")
    with TestClient(_app(submission_env, other)) as client:
        listing = client.get("/api/skills")
    published = next(skill for skill in listing.json()["skills"] if skill["name"] == "team-helper")
    assert published["category"] == "public"
    assert published["origin"] == "managed"
    # The administrator approved it; the submitter authored it.
    assert published["published_by"] == str(admin.id)
    assert published["editable"] is False

    with TestClient(_app(submission_env, member)) as client:
        own_listing = client.get("/api/skills")
    own = next(skill for skill in own_listing.json()["skills"] if skill["name"] == "team-helper")
    assert own["category"] == "custom"

    # The decision is final and the snapshot is gone.
    assert not (submission_env.root / "skills" / "submissions" / submission_id / "team-helper").exists()
    assert [item["status"] for item in _submissions(submission_env, member)] == ["approved"]


def test_only_an_admin_can_approve_or_reject(submission_env):
    member = _member()
    _write_custom_skill(submission_env.root, str(member.id), "team-helper")
    submission_id = _submit(submission_env, member, "team-helper").json()["id"]

    with TestClient(_app(submission_env, member)) as client:
        approve = client.post(f"/api/skills/submissions/{submission_id}/approve", json={})
        reject = client.post(f"/api/skills/submissions/{submission_id}/reject", json={"reason": "no"})

    assert approve.status_code == 403, approve.text
    assert reject.status_code == 403, reject.text
    assert not (submission_env.root / "skills" / "managed" / "team-helper").exists()


def test_a_blocking_finding_never_enters_the_queue(submission_env):
    member = _member()
    # A nested SKILL.md is a structural blocker: one package may ship exactly
    # one skill at its root.
    skill_dir = _write_custom_skill(submission_env.root, str(member.id), "nested-helper")
    nested = skill_dir / "inner"
    nested.mkdir()
    (nested / "SKILL.md").write_text(_skill_markdown("inner"), encoding="utf-8")

    response = _submit(submission_env, member, "nested-helper")

    assert response.status_code == 400, response.text
    detail = response.json()["detail"]
    assert detail["skill_name"] == "nested-helper"
    assert any(finding["severity"] == "blocker" for finding in detail["findings"])
    assert _submissions(submission_env, member) == []
    assert skill_submissions.list_submissions(root=submission_env.root / "skills" / "submissions") == []


def test_approval_refuses_a_snapshot_that_changed_after_review(submission_env):
    admin = _admin()
    member = _member()
    _write_custom_skill(submission_env.root, str(member.id), "team-helper")
    submission_id = _submit(submission_env, member, "team-helper").json()["id"]

    snapshot_md = submission_env.root / "skills" / "submissions" / submission_id / "team-helper" / "SKILL.md"
    snapshot_md.write_text(_skill_markdown("team-helper", "Swapped after review"), encoding="utf-8")

    with TestClient(_app(submission_env, admin)) as client:
        response = client.post(f"/api/skills/submissions/{submission_id}/approve", json={})

    assert response.status_code == 409, response.text
    assert "changed after it was reviewed" in response.json()["detail"]
    assert not (submission_env.root / "skills" / "managed" / "team-helper").exists()


def test_rejection_keeps_nothing_published_and_shows_the_reason(submission_env):
    admin = _admin()
    member = _member()
    _write_custom_skill(submission_env.root, str(member.id), "team-helper")
    submission_id = _submit(submission_env, member, "team-helper").json()["id"]

    with TestClient(_app(submission_env, admin)) as client:
        response = client.post(
            f"/api/skills/submissions/{submission_id}/reject",
            json={"reason": "Too specific to one team."},
        )
        again = client.post(
            f"/api/skills/submissions/{submission_id}/reject",
            json={"reason": "Still no."},
        )

    assert response.status_code == 200, response.text
    assert response.json()["status"] == "rejected"
    assert response.json()["reason"] == "Too specific to one team."
    assert again.status_code == 409, again.text
    assert not (submission_env.root / "skills" / "managed" / "team-helper").exists()

    visible = _submissions(submission_env, member)
    assert [(item["status"], item["reason"]) for item in visible] == [("rejected", "Too specific to one team.")]
    assert not (submission_env.root / "skills" / "submissions" / submission_id / "team-helper").exists()


def test_a_second_pending_submission_for_the_same_skill_conflicts(submission_env):
    member = _member()
    _write_custom_skill(submission_env.root, str(member.id), "team-helper")
    assert _submit(submission_env, member, "team-helper").status_code == 202

    duplicate = _submit(submission_env, member, "team-helper")

    assert duplicate.status_code == 409, duplicate.text
    assert "already has a pending submission" in duplicate.json()["detail"]


def test_pending_submissions_are_capped_per_user(submission_env):
    member = _member()
    names = [f"helper-{index}" for index in range(skill_submissions.MAX_PENDING_PER_USER + 1)]
    for name in names:
        _write_custom_skill(submission_env.root, str(member.id), name)

    for name in names[: skill_submissions.MAX_PENDING_PER_USER]:
        assert _submit(submission_env, member, name).status_code == 202

    exhausted = _submit(submission_env, member, names[-1])

    assert exhausted.status_code == 429, exhausted.text
    assert "pending submissions" in exhausted.json()["detail"]


def test_a_submitter_can_withdraw_but_not_delete_another_users_entry(submission_env):
    member = _member()
    other = _member("other@example.com")
    _write_custom_skill(submission_env.root, str(member.id), "team-helper")
    submission_id = _submit(submission_env, member, "team-helper").json()["id"]

    with TestClient(_app(submission_env, other)) as client:
        foreign = client.delete(f"/api/skills/submissions/{submission_id}")
    assert foreign.status_code == 404, foreign.text

    with TestClient(_app(submission_env, member)) as client:
        withdrawn = client.delete(f"/api/skills/submissions/{submission_id}")
        missing = client.delete(f"/api/skills/submissions/{submission_id}")

    assert withdrawn.status_code == 200, withdrawn.text
    assert withdrawn.json() == {"success": True}
    assert missing.status_code == 404, missing.text
    assert _submissions(submission_env, member) == []


def test_a_malformed_submission_id_is_not_a_path_traversal(submission_env):
    member = _member()

    with TestClient(_app(submission_env, member)) as client:
        response = client.delete("/api/skills/submissions/..%2F..%2Fetc")

    assert response.status_code in {404, 405}, response.text


def test_an_admin_submission_skips_the_queue_but_not_the_scan(submission_env):
    admin = _admin()
    _write_custom_skill(submission_env.root, str(admin.id), "team-helper")
    risky = _write_custom_skill(submission_env.root, str(admin.id), "nested-helper")
    nested = risky / "inner"
    nested.mkdir()
    (nested / "SKILL.md").write_text(_skill_markdown("inner"), encoding="utf-8")

    accepted = _submit(submission_env, admin, "team-helper")
    refused = _submit(submission_env, admin, "nested-helper")

    assert accepted.status_code == 202, accepted.text
    assert accepted.json()["status"] == "approved"
    assert (submission_env.root / "skills" / "managed" / "team-helper" / "SKILL.md").exists()
    assert refused.status_code == 400, refused.text
    assert not (submission_env.root / "skills" / "managed" / "nested-helper").exists()


def test_approval_of_a_release_builtin_name_is_a_conflict(submission_env):
    """A managed copy of a built-in name would be shadowed, so approval refuses."""
    admin = _admin()
    member = _member()
    builtin = submission_env.skills_root / "public" / "chart-visualization"
    builtin.mkdir()
    (builtin / "SKILL.md").write_text(_skill_markdown("chart-visualization"), encoding="utf-8")
    _write_custom_skill(submission_env.root, str(member.id), "chart-visualization")
    submission_id = _submit(submission_env, member, "chart-visualization").json()["id"]

    with TestClient(_app(submission_env, admin)) as client:
        response = client.post(f"/api/skills/submissions/{submission_id}/approve", json={})

    assert response.status_code == 409, response.text
    assert "built-in" in response.json()["detail"]
