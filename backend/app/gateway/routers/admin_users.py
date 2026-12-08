"""Admin user-management surface: list users and assign system roles.

RFC #4063 / issue #3462 gap 2: the RBAC provider accepts arbitrary configured
role names (``guest``, ...), but no surface could assign them to real users —
``User.system_role`` was pinned to admin/user at the API layer while the DB
column stayed a plain string for exactly this future. This router is that
surface: admin-only (§12 Q6 — management surfaces stay admin-gated), role
names validated against the provider's configured roles, and the last
remaining admin cannot be demoted (bootstrap lockout protection).

Enforcement is unchanged: the assignment only changes which role the
principal carries; the Gateway's ``@require_permission`` route guards and the
runtime provider decisions remain the single enforcement points.
"""

from __future__ import annotations

from typing import TYPE_CHECKING
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, EmailStr, Field, field_validator

from app.gateway.auth.repositories.base import LastActiveAdminError, LastAdminRemainsError, UserNotFoundError
from app.gateway.authz import assignable_role_names
from app.gateway.deps import get_local_provider, get_user_repository, require_admin_user
from app.gateway.quota import PERIODS, status_for_user

if TYPE_CHECKING:
    from app.gateway.auth.repositories.sqlite import SQLiteUserRepository

from app.gateway.auth.models import UserResponse

router = APIRouter(prefix="/api/v1/admin/users", tags=["admin-users"])


class UserAccountUpdate(BaseModel):
    """Partial account update: role and/or enable-disable.

    Omitted fields are unchanged; each present field routes to its
    field-scoped writer (update_system_role / set_disabled) so role,
    credentials, and lifecycle state can never clobber one another.
    """

    system_role: str | None = Field(None, min_length=1, max_length=16, description="Built-in (admin/user) or a role configured in the authorization provider's roles mapping")
    disabled: bool | None = Field(None, description="Suspend (true) or restore (false) the account; every authentication surface rejects a disabled account")


def _to_response(user) -> UserResponse:
    return UserResponse(
        id=str(user.id),
        email=str(user.email),
        system_role=str(user.system_role),
        needs_setup=bool(getattr(user, "needs_setup", False)),
        oauth_provider=getattr(user, "oauth_provider", None),
        disabled=bool(getattr(user, "disabled", False)),
        quota_tokens=getattr(user, "quota_tokens", None),
        quota_period=getattr(user, "quota_period", "monthly") or "monthly",
    )


def _validate_period(value: str) -> str:
    if value not in PERIODS:
        raise ValueError(f"unknown quota period '{value}'; expected one of {list(PERIODS)}")
    return value


class AdminUserCreate(BaseModel):
    """Operator-created account.

    Created through :meth:`LocalAuthProvider.create_user`, so the password goes
    through the same bcrypt path as self-registration and the email uniqueness
    pre-check applies. ``needs_setup`` is forced off: an operator who typed a
    password has already completed the account's setup.
    """

    email: EmailStr
    password: str = Field(..., min_length=8)
    system_role: str = Field(default="user", min_length=1, max_length=16)
    quota_tokens: int | None = Field(default=None, ge=0, description="Token allowance; omit or null for unlimited")
    quota_period: str = Field(default="monthly")

    _period = field_validator("quota_period")(classmethod(lambda cls, v: _validate_period(v)))


class AdminPasswordReset(BaseModel):
    new_password: str = Field(..., min_length=8)


class QuotaUpdate(BaseModel):
    """Absolute allowance, not a delta.

    ``quota_tokens: null`` clears the limit. Setting an allowance also fixes the
    period, because the two only make sense together.
    """

    quota_tokens: int | None = Field(...)
    quota_period: str = Field(default="monthly")

    _period = field_validator("quota_period")(classmethod(lambda cls, v: _validate_period(v)))


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_user_account(request: Request, body: AdminUserCreate, repository: SQLiteUserRepository = Depends(get_user_repository)) -> UserResponse:
    """Create an account (admin-only)."""
    await require_admin_user(request, detail="account creation requires an admin credential")

    if body.system_role not in assignable_role_names():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"unknown role '{body.system_role}'; assignable roles: {sorted(assignable_role_names())}",
        )

    from app.gateway.routers.auth import _validate_strong_password

    try:
        _validate_strong_password(body.password)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from None

    try:
        user = await get_local_provider().create_user(
            email=str(body.email),
            password=body.password,
            system_role=body.system_role,
            needs_setup=False,
        )
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="email already registered",
        ) from None

    if body.quota_tokens is not None:
        user = await repository.update_quota(str(user.id), body.quota_tokens, body.quota_period)
    return _to_response(user)


@router.post("/{user_id}/reset-password")
async def reset_user_password(
    request: Request,
    user_id: UUID,
    body: AdminPasswordReset,
    repository: SQLiteUserRepository = Depends(get_user_repository),
) -> UserResponse:
    """Replace an account's password and invalidate its live sessions."""
    await require_admin_user(request, detail="password resets require an admin credential")

    from app.gateway.auth.password import hash_password_async
    from app.gateway.routers.auth import _validate_strong_password

    try:
        _validate_strong_password(body.new_password)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from None
    try:
        user = await repository.set_password_hash(str(user_id), await hash_password_async(body.new_password))
    except UserNotFoundError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="user not found") from None
    return _to_response(user)


@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_user_account(request: Request, user_id: UUID, repository: SQLiteUserRepository = Depends(get_user_repository)) -> Response:
    """Delete an account row (admin-only).

    The account's threads, runs and files are retained: they are the record of
    what it did, and destroying them is a separate, explicit decision.
    """
    await require_admin_user(request, detail="account deletion requires an admin credential")
    try:
        await repository.delete_user(str(user_id))
    except UserNotFoundError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="user not found") from None
    except LastActiveAdminError:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="cannot delete the last remaining active admin") from None
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put("/{user_id}/quota")
async def set_user_quota(
    request: Request,
    user_id: UUID,
    body: QuotaUpdate,
    repository: SQLiteUserRepository = Depends(get_user_repository),
) -> UserResponse:
    """Set or clear an account's token allowance (admin-only)."""
    await require_admin_user(request, detail="quota changes require an admin credential")
    try:
        user = await repository.update_quota(str(user_id), body.quota_tokens, body.quota_period)
    except UserNotFoundError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="user not found") from None
    return _to_response(user)


@router.get("/{user_id}/usage")
async def get_user_usage(request: Request, user_id: UUID) -> dict:
    """Current-window spend for one account (admin-only)."""
    await require_admin_user(request, detail="usage reads require an admin credential")
    quota = await status_for_user(str(user_id))
    if quota is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="user not found")
    return {
        "user_id": quota.user_id,
        "quota_tokens": quota.quota_tokens,
        "quota_period": quota.quota_period,
        "used_tokens": quota.used_tokens,
        "remaining_tokens": quota.remaining_tokens,
        "window_start": quota.window_start,
        "resets_at": quota.resets_at,
    }


@router.get("")
async def list_users(request: Request, repository: SQLiteUserRepository = Depends(get_user_repository)) -> list[UserResponse]:
    """List all users with their system role (admin-only)."""
    await require_admin_user(request, detail="admin user listing requires an admin credential")
    users = await repository.list_users()
    return [_to_response(user) for user in users]


@router.patch("/{user_id}")
async def update_user_account(
    request: Request,
    user_id: UUID,
    update: UserAccountUpdate,
    repository: SQLiteUserRepository = Depends(get_user_repository),
) -> UserResponse:
    """Update a user's account: assign a role and/or enable/disable (admin-only).

    The role must be a built-in ("admin"/"user") or declared in the
    authorization provider's roles configuration — an unknown name would make
    the user's principal fall through to ``default_role`` on every decision,
    which is never what an operator intended. Demoting the last remaining
    admin, and disabling the last remaining ACTIVE admin, are both rejected
    so a deployment cannot lock itself out of management. Each present field
    routes to its field-scoped, serialized writer; enforcement of the
    disabled state happens at every authentication surface (password login,
    JWT sessions, PATs, OAuth provisioning), not here.
    """
    await require_admin_user(request, detail="account updates require an admin credential")

    if update.system_role is None and update.disabled is None:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="nothing to update: provide system_role and/or disabled")

    if update.system_role is not None:
        assignable = assignable_role_names()
        if update.system_role not in assignable:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"unknown role '{update.system_role}'; assignable roles: {sorted(assignable)}",
            )

    user: object | None = None
    try:
        if update.system_role is not None:
            # Single serialized column write: the last-admin count and the
            # write share one transaction (two concurrent demotions cannot
            # both pass), and credential writers can never race this — see
            # SQLiteUserRepository.update_system_role / update_user.
            user = await repository.update_system_role(str(user_id), update.system_role)
        if update.disabled is not None:
            # Same serialization for the active-admin guard; re-enabling is
            # always allowed.
            user = await repository.set_disabled(str(user_id), update.disabled)
    except UserNotFoundError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="user not found") from None
    except LastAdminRemainsError:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="cannot demote the last remaining admin") from None
    except LastActiveAdminError:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="cannot disable the last remaining active admin") from None

    assert user is not None
    return _to_response(user)
