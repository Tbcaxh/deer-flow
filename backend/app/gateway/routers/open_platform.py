"""The signed-in account's own credentials for external open platforms.

Every path is scoped to ``request.state.user``: there is no operator view and no
way to address another account's row, because a credential is a personal secret,
not deployment configuration. The listing returns summaries with only the last
four characters of the token; the secret itself is returned by the explicit
``GET /{platform_key}/token`` reveal endpoint and nowhere else, so a page that
merely lists platforms never carries the token.

Storage runs through :mod:`deerflow.open_platform.store`, which opens the shared
synchronous engine; every call therefore goes through ``asyncio.to_thread`` or
``run_drained_write`` so the event loop stays free.
"""

from __future__ import annotations

import asyncio
import logging

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict, Field

from app.gateway.persistent_writes import run_drained_write
from deerflow.open_platform.store import (
    CredentialNotFound,
    OpenPlatformError,
    OpenPlatformUnavailable,
    PlatformAlreadyExists,
    PlatformKeyInvalid,
    delete_credential,
    list_credentials,
    load_credential,
    save_credential,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/open-platform", tags=["open-platform"])

_TOKEN_MAX_CHARS = 8192


class CredentialCreate(BaseModel):
    """A new platform entry: key, label, optional endpoint and the token."""

    model_config = ConfigDict(extra="forbid")

    platform_key: str = Field(..., min_length=1, max_length=64, description="Machine-safe identifier tools look up, e.g. pms")
    display_name: str = Field(..., min_length=1, max_length=120)
    base_url: str | None = Field(default=None, max_length=1024)
    token: str = Field(..., min_length=1, max_length=_TOKEN_MAX_CHARS)


class CredentialUpdate(BaseModel):
    """A partial edit. Omitted fields keep their stored value; an empty token keeps the old one."""

    model_config = ConfigDict(extra="forbid")

    platform_key: str | None = Field(
        default=None,
        min_length=1,
        max_length=64,
        description="A new key to rename this platform to; omit to keep the current one",
    )
    display_name: str | None = Field(default=None, max_length=120)
    base_url: str | None = Field(default=None, max_length=1024)
    token: str | None = Field(default=None, max_length=_TOKEN_MAX_CHARS)


def _caller(request: Request):
    """The authenticated account; ``AuthMiddleware`` already stamped it."""
    user = getattr(request.state, "user", None)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Authentication required")
    return user


def _unavailable(exc: OpenPlatformUnavailable) -> HTTPException:
    logger.warning("open platform credentials unavailable: %s", exc)
    return HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "开放式平台凭证存储不可用")


@router.get("")
async def list_my_credentials(request: Request) -> dict:
    """This account's platforms, newest token state first by key."""
    owner = str(_caller(request).id)
    try:
        credentials = await asyncio.to_thread(list_credentials, owner)
    except OpenPlatformUnavailable as exc:
        raise _unavailable(exc) from None
    return {"credentials": credentials}


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_credential(request: Request, body: CredentialCreate) -> dict:
    """Add a platform. A key the account already has is a conflict, not an overwrite."""
    owner = str(_caller(request).id)
    try:
        return await run_drained_write(
            "create open platform credential",
            save_credential,
            (OpenPlatformError,),
            owner,
            body.platform_key,
            display_name=body.display_name,
            base_url=body.base_url,
            token=body.token,
            create_only=True,
        )
    except PlatformKeyInvalid as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(exc)) from None
    except PlatformAlreadyExists as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from None
    except OpenPlatformUnavailable as exc:
        raise _unavailable(exc) from None
    except OpenPlatformError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from None


@router.patch("/{platform_key}")
async def update_credential(request: Request, platform_key: str, body: CredentialUpdate) -> dict:
    """Rename, re-point or re-key one platform; an empty token leaves it unchanged."""
    owner = str(_caller(request).id)
    payload = body.model_dump(exclude_unset=True)
    token = payload.get("token")
    # A blank field is "keep the current token", not "store an empty secret".
    if isinstance(token, str) and not token.strip():
        token = None

    try:
        current = await asyncio.to_thread(list_credentials, owner)
    except OpenPlatformUnavailable as exc:
        raise _unavailable(exc) from None
    existing = next((row for row in current if row["platform_key"] == platform_key), None)
    if existing is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "platform not found")

    try:
        return await run_drained_write(
            "update open platform credential",
            save_credential,
            (OpenPlatformError,),
            owner,
            platform_key,
            display_name=payload.get("display_name") or existing["display_name"],
            base_url=payload.get("base_url") if "base_url" in payload else existing["base_url"],
            token=token,
            create_only=False,
            new_platform_key=payload.get("platform_key"),
        )
    except PlatformKeyInvalid as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(exc)) from None
    except PlatformAlreadyExists as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from None
    except OpenPlatformUnavailable as exc:
        raise _unavailable(exc) from None
    except OpenPlatformError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from None


@router.get("/{platform_key}/token")
async def reveal_credential_token(request: Request, platform_key: str) -> dict:
    """Return the stored token in clear, for the owner's own "show token" action.

    Kept out of the listing so a page load never ships the secret; the settings
    UI asks for it only when the user reveals it, and again on demand while
    editing.
    """
    owner = str(_caller(request).id)
    try:
        credential = await asyncio.to_thread(load_credential, owner, platform_key)
    except PlatformKeyInvalid as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(exc)) from None
    except CredentialNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, str(exc)) from None
    except OpenPlatformUnavailable as exc:
        raise _unavailable(exc) from None
    return {"platform_key": credential["platform_key"], "token": credential["token"]}


@router.delete("/{platform_key}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_credential_route(request: Request, platform_key: str) -> None:
    """Forget one platform. Tools that need it then report it as unconfigured."""
    owner = str(_caller(request).id)
    try:
        removed = await run_drained_write(
            "delete open platform credential",
            delete_credential,
            (OpenPlatformError,),
            owner,
            platform_key,
        )
    except PlatformKeyInvalid as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(exc)) from None
    except OpenPlatformUnavailable as exc:
        raise _unavailable(exc) from None
    except CredentialNotFound:
        removed = False
    if not removed:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "platform not found")
