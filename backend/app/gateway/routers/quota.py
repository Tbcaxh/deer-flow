"""Token-quota surfaces: the account's own view and the operator's inbox.

Two routers in one module because they are two sides of one object: ``router``
serves the signed-in account (what do I have left, please raise it) and
``admin_router`` serves the operator (everyone's spend, decide the asks). Both
read the same accounting code in :mod:`app.gateway.quota` so a user and an admin
can never disagree about a number.

Authentication is not repeated here: every path is non-public, so
``AuthMiddleware`` has already resolved ``request.state.user``. Authorization is
per-endpoint — the admin side calls ``require_admin_user`` explicitly.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field

from app.gateway.deps import get_current_user_from_request, get_user_repository, require_admin_user
from app.gateway.quota import (
    REQUEST_PENDING,
    create_request,
    decide_request,
    list_requests,
    status_for_user,
    statuses_for_users,
)

router = APIRouter(prefix="/api/v1/quota", tags=["quota"])
admin_router = APIRouter(prefix="/api/v1/admin", tags=["admin-quota"])

_REASON_MAX_CHARS = 500


class QuotaRequestCreate(BaseModel):
    """A user's ask for a larger allowance."""

    requested_tokens: int = Field(..., gt=0, description="Allowance the account is asking for")
    reason: str | None = Field(default=None, max_length=_REASON_MAX_CHARS)


class QuotaDecision(BaseModel):
    """An operator's verdict on one request."""

    approve: bool
    granted_tokens: int | None = Field(default=None, gt=0, description="Allowance to grant; defaults to the requested amount")
    note: str | None = Field(default=None, max_length=_REASON_MAX_CHARS)


async def _caller(request: Request):
    """The authenticated account for this request.

    ``AuthMiddleware`` has already resolved and stamped ``request.state.user``
    for every non-public path, so reading it avoids a second JWT decode and
    database read per call. The fallback keeps these routes usable in a bare
    app composition that mounts the router without the middleware.
    """
    user = getattr(request.state, "user", None)
    if user is not None:
        return user
    return await get_current_user_from_request(request)


def _status_payload(quota) -> dict:
    return {
        "user_id": quota.user_id,
        "quota_tokens": quota.quota_tokens,
        "quota_period": quota.quota_period,
        "used_tokens": quota.used_tokens,
        "remaining_tokens": quota.remaining_tokens,
        "window_start": quota.window_start,
        "resets_at": quota.resets_at,
    }


@router.get("/me")
async def get_my_quota(request: Request) -> dict:
    """The signed-in account's allowance, spend and reset instant."""
    user = await _caller(request)
    quota = await status_for_user(str(user.id))
    if quota is None:
        # Synthetic principals (auth-disabled mode) have no account row.
        return {"user_id": str(user.id), "quota_tokens": None, "quota_period": "total", "used_tokens": 0, "remaining_tokens": None, "window_start": None, "resets_at": None}
    return _status_payload(quota)


@router.get("/requests")
async def list_my_requests(request: Request, limit: int = Query(default=20, ge=1, le=100)) -> dict:
    """The signed-in account's own request history."""
    user = await _caller(request)
    return {"requests": await list_requests(user_id=str(user.id), limit=limit)}


@router.post("/requests", status_code=status.HTTP_201_CREATED)
async def create_my_request(request: Request, body: QuotaRequestCreate) -> dict:
    """Ask for a larger allowance.

    A second open request replaces the first rather than queueing beside it, so
    repeated taps do not look like repeated asks in the admin inbox.
    """
    user = await _caller(request)
    return await create_request(str(user.id), body.requested_tokens, body.reason)


@admin_router.get("/quotas")
async def list_quotas(request: Request, repository=Depends(get_user_repository)) -> dict:
    """Every account's allowance and current-window spend (admin-only).

    One grouped query for the usage side; the user list itself is bounded by the
    deployment's account count.
    """
    await require_admin_user(request, detail="quota listing requires an admin credential")
    users = await repository.list_users()
    statuses = await statuses_for_users([str(user.id) for user in users])
    return {
        "users": [
            {
                "id": str(user.id),
                "email": str(user.email),
                "system_role": str(user.system_role),
                "disabled": bool(getattr(user, "disabled", False)),
                **_status_payload(statuses[str(user.id)]),
            }
            for user in users
        ]
    }


@admin_router.get("/quota-requests")
async def list_quota_requests(
    request: Request,
    status_filter: str | None = Query(default=REQUEST_PENDING, alias="status", description="pending | approved | rejected | all"),
    limit: int = Query(default=100, ge=1, le=500),
) -> dict:
    """The operator's inbox of increase requests (admin-only)."""
    await require_admin_user(request, detail="quota requests require an admin credential")
    status_value = None if status_filter in (None, "all") else status_filter
    return {"requests": await list_requests(status=status_value, limit=limit)}


@admin_router.post("/quota-requests/{request_id}/decide")
async def decide_quota_request(request: Request, request_id: str, body: QuotaDecision) -> dict:
    """Approve or reject one request (admin-only).

    Approval adds the granted amount to the account's allowance, so the
    decision and the new total land in one transaction.
    """
    await require_admin_user(request, detail="quota decisions require an admin credential")
    admin = await _caller(request)
    try:
        decided = await decide_request(request_id, approve=body.approve, decided_by=str(admin.id), granted_tokens=body.granted_tokens)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from None
    if decided is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="request not found")
    return decided
