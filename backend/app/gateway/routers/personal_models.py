"""Owner-scoped model profiles that any signed-in account can add.

Every account may keep its own small catalog next to the shared one, so a user
can point chat at a provider the operator never configured. The catalog is
private: the owner comes from the session, never from the body or the URL, and a
listing only ever projects the caller's own records.

Because the endpoint is user-supplied, a custom base URL must resolve to a public
address (``personal_models.endpoint_is_public``). The gateway guide restricts
arbitrary endpoints to trusted administrators for that reason; this surface keeps
the same rule by refusing loopback, private, link-local and metadata targets.
"""

import asyncio
import logging

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict

from app.gateway.model_probe import run_probe
from app.gateway.persistent_writes import run_drained_write
from app.gateway.routers.managed_models import RedactedModelRoute
from deerflow.config.app_config import get_app_config
from deerflow.config.managed_model_providers import PROVIDERS
from deerflow.config.managed_models import ManagedModel, ManagedModelInputError, retained_api_key
from deerflow.config.personal_models import PERSONAL_MODEL_NAME_PREFIX, PersonalModelStore, endpoint_is_public

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/personal-models", tags=["models"], route_class=RedactedModelRoute)


class SavePersonalModelRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    config: ManagedModel
    expected_revision: str | None = None


def _owner(request: Request) -> str:
    user = getattr(request.state, "user", None)
    if user is None:
        raise HTTPException(401, "Authentication required")
    return str(user.id)


def _require_public_endpoint(profile: ManagedModel) -> None:
    """Only a custom endpoint can point anywhere; a preset owns its own host."""
    if profile.provider != "openai-compatible" or not profile.base_url:
        return
    if not endpoint_is_public(profile.base_url):
        raise HTTPException(
            422,
            {
                "code": "endpoint_not_allowed",
                "message": "This endpoint resolves to a private or local address; use a public base URL",
            },
        )


def _list_own(owner: str) -> dict:
    return {"models": [{**record.public(), "source": "personal"} for record in PersonalModelStore(owner).list()]}


@router.get("/providers")
async def list_providers(request: Request):
    """Static provider metadata; endpoints stay in the backend registry."""
    _owner(request)
    return {"providers": [provider.public() for provider in PROVIDERS]}


@router.get("")
async def list_personal_models(request: Request):
    owner = _owner(request)
    try:
        return await asyncio.to_thread(_list_own, owner)
    except ValueError:
        raise HTTPException(503, "Personal model storage is unavailable; check the catalog and encryption key") from None


def _save(owner: str, body: SavePersonalModelRequest) -> ManagedModel:
    shared = get_app_config()
    reserved = {item.name for item in shared.models}
    if body.config.name and not body.config.name.startswith(PERSONAL_MODEL_NAME_PREFIX):
        raise HTTPException(422, {"code": "invalid_model", "message": "Personal model names must keep the personal- prefix"})
    # The merge drops a personal entry whose name a shared model already owns, so
    # refuse the collision here instead of saving a model that never appears.
    if body.config.name in reserved:
        raise HTTPException(409, "That name belongs to a shared model; choose another")
    _require_public_endpoint(body.config)
    try:
        return PersonalModelStore(owner).save(
            body.config,
            expected_revision=body.expected_revision,
            reserved_names=reserved,
            name_prefix=PERSONAL_MODEL_NAME_PREFIX,
        )
    except ManagedModelInputError as exc:
        raise HTTPException(422, {"code": "model_key_or_capabilities", "message": str(exc)}) from None
    except FileExistsError:
        raise HTTPException(409, "Model changed or already exists; reload before saving") from None
    except FileNotFoundError:
        raise HTTPException(404, "Model no longer exists") from None
    except (ValueError, OSError):
        raise HTTPException(503, "Personal model storage is unavailable") from None


def _save_with_failure_logging(owner: str, body: SavePersonalModelRequest):
    try:
        return _save(owner, body)
    except HTTPException as exc:
        if exc.status_code >= 500:
            logger.error("Personal model save failed (HTTP %d)", exc.status_code)
        raise
    except Exception as exc:
        # Storage exceptions can contain credentials; retain only the type.
        logger.error("Personal model save failed (%s)", type(exc).__name__)
        raise


@router.put("")
async def save_personal_model(request: Request, body: SavePersonalModelRequest):
    owner = _owner(request)
    # The shared catalog is read for reserved names, so keep both reads off the loop.
    saved = await run_drained_write("Save personal model", _save_with_failure_logging, (HTTPException,), owner, body)
    return saved.public()


def _probe_profile(owner: str, body: SavePersonalModelRequest) -> ManagedModel:
    previous = None
    if body.expected_revision is not None:
        previous = next((item for item in PersonalModelStore(owner).list() if item.name == body.config.name), None)
        if previous is None or previous.revision != body.expected_revision:
            raise HTTPException(409, "Model changed; reload before testing")
    profile = body.config.model_copy(update={"api_key": retained_api_key(body.config, previous)})
    if profile.provider != "openai-compatible" and not (profile.api_key and profile.api_key.get_secret_value()):
        raise ManagedModelInputError("This provider requires an API key")
    _require_public_endpoint(profile)
    return profile


@router.post("/test")
async def test_personal_model(request: Request, body: SavePersonalModelRequest):
    """Probe a draft with the chat factory without saving it."""
    owner = _owner(request)
    try:
        profile = await asyncio.to_thread(_probe_profile, owner, body)
        return await run_probe(profile)
    except HTTPException:
        raise
    except ManagedModelInputError:
        return {"ok": False, "message": "missing_api_key"}
    except (OSError, ValueError):
        return {"ok": False, "message": "connection_failed"}


@router.delete("/{name}")
async def delete_personal_model(name: str, request: Request):
    owner = _owner(request)

    def remove() -> None:
        try:
            PersonalModelStore(owner).delete(name)
        except FileNotFoundError:
            raise HTTPException(404, "Model no longer exists") from None
        except (ValueError, OSError):
            raise HTTPException(503, "Personal model storage is unavailable") from None

    await asyncio.to_thread(remove)
    return {"deleted": name}
