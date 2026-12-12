"""Authorization regression tests for the skills router.

Skill install is a **per-user write**: the archive comes from the caller's own
thread storage and the target directory is derived from the caller's identity,
so every authenticated user may install into their own custom tree. This
matches agent-managed writes under ``skill_evolution``, which already reach the
same directory with the same static and model scans.

Managing an installed skill is the same per-user write: toggling a custom,
legacy or integration skill writes the caller's own ``_skill_states.json`` and
deleting a custom skill removes it from ``users/<id>/skills/custom/``. Both are
open to any authenticated user, which closes the loop "you can install it, you
can remove it".

The endpoints that write global shared state stay admin-only: toggling PUBLIC
skills writes ``extensions_config.json``, and the endpoints that expose or
mutate raw custom-skill content/history plus the catalog reload remain guarded,
because those change what every tenant's agent sees.

These tests pin both halves of that boundary: a normal authenticated
(non-admin) user must receive 403 on every guarded endpoint, and must reach the
handler on the per-user endpoints.
"""

from __future__ import annotations

import json
from io import BytesIO
from types import SimpleNamespace
from uuid import uuid4

from _router_auth_helpers import make_authed_test_app
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.datastructures import FormData, UploadFile

from app.gateway.auth.models import User
from app.gateway.deps import get_config
from app.gateway.routers import skills as skills_router
from deerflow.config.authorization_config import AuthorizationConfig


def _make_user(system_role: str) -> User:
    return User(email=f"{system_role}-test@example.com", password_hash="x", system_role=system_role, id=uuid4())


def _make_app(*, system_role: str) -> FastAPI:
    config = SimpleNamespace(
        skills=SimpleNamespace(get_skills_path=lambda: "/tmp/skills", container_path="/mnt/skills", use="deerflow.skills.storage.local_skill_storage:LocalSkillStorage"),
        skill_evolution=SimpleNamespace(enabled=True, moderation_model_name=None),
    )
    app = make_authed_test_app(user_factory=lambda: _make_user(system_role))
    app.state.config = config
    app.dependency_overrides[get_config] = lambda: config
    app.include_router(skills_router.router)
    return app


# (method, path, json_body) for every endpoint that must require admin.
# Install and per-user management (toggle of a custom/legacy/integration skill,
# DELETE of a custom skill) are deliberately absent: they write only the
# caller's own storage. ``PUT /api/skills/{name}`` stays in this file's scope,
# but only for PUBLIC skills -- see
# ``test_non_admin_public_toggle_still_requires_admin`` below, because the
# handler has to resolve the skill before it knows which state file it would
# write.
_GUARDED_ENDPOINTS = [
    ("post", "/api/skills/reload", None),
    ("get", "/api/skills/custom/demo", None),
    ("put", "/api/skills/custom/demo", {"content": "---\nname: demo\ndescription: hijacked\n---\n"}),
    ("get", "/api/skills/custom/demo/history", None),
    ("post", "/api/skills/custom/demo/rollback", {"history_index": -1}),
    # Publishing writes the shared team set every tenant is prompted with.
    ("post", "/api/skills/demo/publish", {"overwrite": False}),
    ("delete", "/api/skills/demo/publish", None),
    # Approving a submission publishes it, and rejecting one ends another
    # user's request: both are review decisions, not per-user writes.
    ("post", "/api/skills/submissions/" + "0" * 32 + "/approve", {"overwrite": False}),
    ("post", "/api/skills/submissions/" + "0" * 32 + "/reject", {"reason": "no"}),
]


def test_non_admin_is_forbidden_on_all_mutating_skills_endpoints():
    """A normal (non-admin) authenticated user must get 403, never 200/500.

    403 proves the admin guard fired before any business logic ran. If the
    guard were missing the request would instead reach the handler and return
    200 or a 4xx/5xx from the storage layer.
    """
    app = _make_app(system_role="user")
    with TestClient(app) as client:
        for method, path, body in _GUARDED_ENDPOINTS:
            resp = getattr(client, method)(path, json=body) if body is not None else getattr(client, method)(path)
            assert resp.status_code == 403, f"{method.upper()} {path} expected 403 for non-admin, got {resp.status_code}"


def test_non_admin_install_reaches_the_handler(monkeypatch):
    """Install is open to normal users, so the request must pass the auth gate
    and fail later on its own merits instead of returning 403.
    """
    reached = False

    def _resolve_thread_path(thread_id, virtual_path):
        nonlocal reached
        reached = True
        raise FileNotFoundError(virtual_path)

    monkeypatch.setattr(skills_router, "resolve_thread_virtual_path", _resolve_thread_path)
    app = _make_app(system_role="user")

    with TestClient(app) as client:
        response = client.post("/api/skills/install", json={"thread_id": "thread-1", "path": "mnt/user-data/outputs/demo.skill"})

    assert response.status_code == 404, response.text
    assert reached is True


def test_non_admin_upload_still_authenticates_before_multipart_parsing(monkeypatch):
    """Authentication still runs before the body is buffered; the difference is
    that a signed-in member now gets past it.

    A filename without the ``.skill`` suffix fails validation after parsing, so
    a 400 with ``parse_called`` proves this member's upload was processed.
    """
    parse_called = False

    async def _fake_parse(request):
        nonlocal parse_called
        parse_called = True
        return FormData([("archive", UploadFile(filename="demo.zip", file=BytesIO(b"archive bytes")))])

    monkeypatch.setattr(skills_router, "_parse_skill_archive_form", _fake_parse)
    app = _make_app(system_role="user")

    with TestClient(app) as client:
        response = client.post(
            "/api/skills/install/upload",
            files={"archive": ("demo.zip", b"archive bytes", "application/octet-stream")},
        )

    assert response.status_code == 400
    assert parse_called is True


def test_basic_skill_listing_stays_open_to_normal_users(monkeypatch):
    """The basic list/detail endpoints expose only name/description and are
    needed by the normal-user UI, so they must NOT be admin-gated.

    Under per-user skill isolation, ``list_custom_skills`` (GET /api/skills/custom)
    is also open to normal users — they see only their own custom skills.
    """

    def _load_skills(*, enabled_only: bool):
        from pathlib import Path

        from deerflow.skills.types import Skill

        return [
            Skill(
                name="demo",
                description="d",
                license="MIT",
                skill_dir=Path("/tmp/demo"),
                skill_file=Path("/tmp/demo/SKILL.md"),
                relative_path=Path("demo"),
                category="public",
                enabled=True,
            )
        ]

    app = _make_app(system_role="user")
    # list_skills reads config.authorization.fail_closed even when
    # authorization is disabled (mirroring list_models); give the fake the
    # real disabled shape so the open-to-normal-users path stays exercised.
    app.dependency_overrides[get_config] = lambda: SimpleNamespace(authorization=AuthorizationConfig(enabled=False))
    monkeypatch.setattr(skills_router, "_get_user_skill_storage", lambda cfg: SimpleNamespace(load_skills=_load_skills))
    with TestClient(app) as client:
        assert client.get("/api/skills").status_code == 200
        assert client.get("/api/skills/custom").status_code == 200
        assert client.get("/api/skills/demo").status_code == 200


def test_enable_toggle_allowed_for_admin(monkeypatch, tmp_path):
    """`PUT /api/skills/{name}` writes the shared extensions_config.json, so it
    is admin-only. This confirms the guard does not block a legitimate admin.
    """
    from pathlib import Path

    from deerflow.skills.types import Skill

    config_path = tmp_path / "extensions_config.json"
    config_path.write_text(
        json.dumps(
            {
                "mcpServers": {},
                "skills": {},
                "middlewares": ["pkg:Middleware"],
                "mcpInterceptors": ["pkg.interceptor:build"],
            }
        ),
        encoding="utf-8",
    )

    def _load_skills(*, enabled_only: bool):
        return [
            Skill(
                name="demo",
                description="d",
                license="MIT",
                skill_dir=Path("/tmp/demo"),
                skill_file=Path("/tmp/demo/SKILL.md"),
                relative_path=Path("demo"),
                category="public",
                enabled=True,
            )
        ]

    app = _make_app(system_role="admin")
    # Not a real LocalSkillStorage instance, so _write_extensions_skill_state's
    # projection-mutation branch is skipped (nullcontext) and it reads the
    # config_path fresh via ExtensionsConfig.from_file.
    monkeypatch.setattr(skills_router, "_get_user_skill_storage", lambda cfg: SimpleNamespace(load_skills=_load_skills))
    monkeypatch.setattr(skills_router, "reload_extensions_config", lambda: None)
    monkeypatch.setattr(skills_router.ExtensionsConfig, "resolve_config_path", staticmethod(lambda _config_path=None: config_path))

    async def _refresh(_user_id: str):
        return None

    monkeypatch.setattr(skills_router, "refresh_user_skills_system_prompt_cache_async", _refresh)
    with TestClient(app) as client:
        resp = client.put("/api/skills/demo", json={"enabled": False})
        assert resp.status_code == 200, f"admin toggle should succeed, got {resp.status_code}"
    written = json.loads(config_path.read_text(encoding="utf-8"))
    assert written["middlewares"] == ["pkg:Middleware"]
    assert written["mcpInterceptors"] == ["pkg.interceptor:build"]


def test_non_admin_public_toggle_still_requires_admin(monkeypatch):
    """A PUBLIC skill writes the shared extensions_config.json, so the toggle
    must stay admin-only even though the endpoint itself admits members.

    The same branch also covers the non-user-scoped storage fallback, which
    would write that shared file for a non-public skill: the fake storage here
    is a ``SimpleNamespace``, so both conditions hold at once.
    """
    from pathlib import Path

    from deerflow.skills.types import Skill

    def _load_skills(*, enabled_only: bool):
        return [
            Skill(
                name="demo",
                description="d",
                license="MIT",
                skill_dir=Path("/tmp/demo"),
                skill_file=Path("/tmp/demo/SKILL.md"),
                relative_path=Path("demo"),
                category="public",
                enabled=True,
            )
        ]

    monkeypatch.setattr(skills_router, "_get_user_skill_storage", lambda cfg: SimpleNamespace(load_skills=_load_skills))
    app = _make_app(system_role="user")

    with TestClient(app) as client:
        response = client.put("/api/skills/demo", json={"enabled": False})

    assert response.status_code == 403, response.text
    assert response.json()["detail"] == skills_router._ADMIN_REQUIRED_DETAIL


def test_non_admin_delete_reaches_the_handler(monkeypatch):
    """Deleting a custom skill is a per-user write, so a member must get past
    the auth gate and fail later on its own merits instead of returning 403.

    The fake storage reports "not found", which the handler answers with 404 --
    proof that it ran with no admin check in front of it.
    """
    reached = False

    class _Storage:
        def delete_custom_skill(self, name, *, history_meta=None):
            nonlocal reached
            reached = True
            raise FileNotFoundError(name)

    monkeypatch.setattr(skills_router, "_get_user_skill_storage", lambda cfg: _Storage())
    app = _make_app(system_role="user")

    with TestClient(app) as client:
        response = client.delete("/api/skills/custom/demo")

    assert response.status_code == 404, response.text
    assert reached is True
