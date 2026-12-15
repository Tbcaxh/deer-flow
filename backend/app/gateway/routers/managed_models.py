"""Admin-only shared model management. Credentials never leave the server."""

import asyncio
import logging

from fastapi import APIRouter, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator, model_validator

from app.gateway.deps import require_admin_user
from app.gateway.model_probe import run_config_probe, run_probe
from app.gateway.persistent_writes import run_drained_write
from deerflow.config.app_config import AppConfig, get_app_config
from deerflow.config.config_model_overrides import ConfigModelOverride, ConfigModelOverrideStore, config_model_public, effective_config_model, merge_config_patch
from deerflow.config.managed_model_providers import PROVIDERS
from deerflow.config.managed_models import ManagedModel, ManagedModelInputError, ManagedModelStore, retained_api_key
from deerflow.config.model_config import ModelConfig

logger = logging.getLogger(__name__)


class RedactedModelRoute(APIRoute):
    """Pydantic model-level errors can echo an entire draft, including its key."""

    def get_route_handler(self):
        original = super().get_route_handler()

        async def handler(request: Request):
            try:
                return await original(request)
            except RequestValidationError:
                raise HTTPException(422, {"code": "invalid_model", "message": "Invalid model configuration; check provider, model ID and capability fields"}) from None

        return handler


router = APIRouter(prefix="/api/managed-models", tags=["models"], route_class=RedactedModelRoute)
_ADMIN = "Admin privileges are required to manage shared models."


class SaveModelRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    config: ManagedModel
    expected_revision: str | None = None

    @model_validator(mode="before")
    @classmethod
    def reject_preset_routes(cls, value):
        if isinstance(value, dict):
            config = value.get("config")
            if isinstance(config, dict) and config.get("provider", "openai-compatible") != "openai-compatible" and "base_url" in config:
                raise ValueError("Preset endpoints cannot be overridden")
        return value


def _yaml_models(config: AppConfig) -> list[ModelConfig]:
    """The file's own models, before console patches are folded in.

    The console lists what ``config.yaml`` declares — including an entry a patch
    disabled or edited — because a model missing from the list could never be
    re-enabled there. A snapshot with no overlay layer at all never sets the
    private index, so it falls back to its own model list.
    """
    if config._yaml_models:
        return list(config._yaml_models)
    return [item for item in config.models if item.name not in config._managed_model_names]


def _catalog():
    config = get_app_config()
    yaml_models = _yaml_models(config)
    yaml_names = {item.name for item in yaml_models}
    patches = {patch.name: patch for patch in ConfigModelOverrideStore().list()}
    rows = []
    for model in yaml_models:
        patch = patches.get(model.name)
        rows.append(config_model_public(effective_config_model(model, patch) if patch is not None else model, patch))
    return {"models": rows + [{**item.public(), "conflict": item.name in yaml_names} for item in ManagedModelStore().list()]}


@router.get("/providers")
async def list_model_providers(request: Request):
    await require_admin_user(request, detail=_ADMIN)
    return {"providers": [provider.public() for provider in PROVIDERS]}


@router.get("")
async def list_managed_models(request: Request):
    await require_admin_user(request, detail=_ADMIN)
    try:
        return await asyncio.to_thread(_catalog)
    except ValueError:
        raise HTTPException(503, "Managed model storage is unavailable; check the catalog and encryption key") from None


def _save(body: SaveModelRequest):
    config = get_app_config()
    yaml_names = {item.name for item in _yaml_models(config)}
    if body.config.name in yaml_names:
        # A YAML name stays reserved even while a patch disables it: the entry is
        # still the file's model and can be re-enabled, so a managed record must
        # not take the name and split "which model is this" in two.
        raise HTTPException(409, "This model name is reserved by config.yaml")
    reserved_names = yaml_names
    try:
        return ManagedModelStore().save(body.config, expected_revision=body.expected_revision, reserved_names=reserved_names).public()
    except ManagedModelInputError as exc:
        raise HTTPException(422, {"code": "model_key_or_capabilities", "message": str(exc)}) from None
    except FileExistsError:
        raise HTTPException(409, "Model changed or already exists; reload before saving") from None
    except FileNotFoundError:
        raise HTTPException(404, "Model no longer exists") from None
    except (ValueError, OSError):
        raise HTTPException(503, "Managed model storage is unavailable") from None


def _save_with_failure_logging(body: SaveModelRequest):
    """Record save failures before a cancelled caller consumes the worker result."""
    try:
        return _save(body)
    except HTTPException as exc:
        if exc.status_code >= 500:
            logger.error("Managed model save failed (HTTP %d)", exc.status_code)
        raise
    except Exception as exc:
        # Storage exceptions can contain credentials; retain only the type.
        logger.error("Managed model save failed (%s)", type(exc).__name__)
        raise


@router.put("")
async def save_model(request: Request, body: SaveModelRequest):
    await require_admin_user(request, detail=_ADMIN)
    return await run_drained_write("Save managed model", _save_with_failure_logging, (HTTPException,), body)


def _probe_config(body: SaveModelRequest) -> ManagedModel:
    profile = body.config
    previous = None
    if body.expected_revision is not None:
        previous = next((item for item in ManagedModelStore().list() if item.name == profile.name), None)
        if previous is None or previous.revision != body.expected_revision:
            raise HTTPException(409, "Model changed; reload before testing")
    profile = profile.model_copy(update={"api_key": retained_api_key(profile, previous)})
    if profile.provider != "openai-compatible" and not (profile.api_key and profile.api_key.get_secret_value()):
        raise ManagedModelInputError("This provider requires an API key")
    return profile


@router.post("/test")
async def test_model(request: Request, body: SaveModelRequest):
    """Send a bounded streaming tool-call probe without saving the profile."""
    await require_admin_user(request, detail=_ADMIN)
    try:
        profile = await asyncio.to_thread(_probe_config, body)
        return await run_probe(profile)
    except HTTPException:
        raise
    except ManagedModelInputError:
        return {"ok": False, "message": "missing_api_key"}
    except Exception as exc:
        # Provider exception strings may contain keys, URLs or response bodies.
        return {"ok": False, "message": "authentication_failed" if getattr(exc, "status_code", None) in (401, 403) else "connection_failed"}


class ModelConnection(BaseModel):
    """A transient connection draft; credentials never enter a browser query cache."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    provider: str = "openai"
    base_url: str | None = None
    api_key: SecretStr | None = None
    saved_model_name: str | None = Field(default=None, max_length=100)
    expected_revision: str | None = Field(default=None, max_length=100)

    @model_validator(mode="after")
    def valid_connection(self):
        ManagedModel(provider=self.provider, base_url=self.base_url, api_key=self.api_key, model="catalog-check")
        if bool(self.saved_model_name) != bool(self.expected_revision):
            raise ValueError("Saved connection requires its revision")
        return self


class ImportModelRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    connection: ModelConnection
    model: str = Field(min_length=1, max_length=200)

    @field_validator("model")
    @classmethod
    def valid_id(cls, value):
        if value != value.strip():
            raise ValueError("Invalid model ID")
        return ManagedModel.valid_model_id(value)


def _connection_profile(body: ModelConnection, model: str = "catalog-check") -> ManagedModel:
    previous = None
    if body.saved_model_name:
        previous = next((item for item in ManagedModelStore().list() if item.name == body.saved_model_name), None)
        if previous is None or previous.revision != body.expected_revision:
            raise HTTPException(409, "Connection changed; reload before continuing")
    profile = ManagedModel(provider=body.provider, base_url=body.base_url, api_key=body.api_key, model=model)
    profile = profile.model_copy(update={"api_key": retained_api_key(profile, previous)})
    if profile.provider != "openai-compatible" and not (profile.api_key and profile.api_key.get_secret_value()):
        raise HTTPException(422, {"code": "missing_api_key", "message": "Enter the connection API key"})
    return profile


def _same_connection(left: ManagedModel, right: ManagedModel) -> bool:
    return (left.provider, left.base_url, left.api_key) == (right.provider, right.base_url, right.api_key)


def _existing_import(profile: ManagedModel) -> ManagedModel | None:
    return next((item for item in ManagedModelStore().list() if item.model == profile.model and _same_connection(item, profile)), None)


@router.post("/discover")
async def discover_models(request: Request, body: ModelConnection):
    from app.gateway.model_discovery import DiscoveryError, fetch_model_catalog

    await require_admin_user(request, detail=_ADMIN)
    try:
        profile = await asyncio.to_thread(_connection_profile, body)
        ids, truncated = await fetch_model_catalog(profile)
        records = await asyncio.to_thread(lambda: ManagedModelStore().list())
        configured = {item.model for item in records if _same_connection(item, profile)}
        return {"models": [{"id": mid, "configured": mid in configured} for mid in ids], "truncated": truncated}
    except DiscoveryError as exc:
        raise HTTPException(502, {"code": exc.code, "message": "Could not retrieve the model catalog"}) from None
    except (OSError, ValueError):
        raise HTTPException(503, "Managed model storage is unavailable") from None


def _save_import(profile: ManagedModel, connection: ModelConnection):
    config = get_app_config()
    reserved = {item.name for item in _yaml_models(config)}
    source = (connection.saved_model_name, connection.expected_revision) if connection.saved_model_name and connection.expected_revision else None
    try:
        return ManagedModelStore().save(profile, expected_revision=None, reserved_names=reserved, deduplicate=True, expected_source=source).public()
    except FileExistsError:
        raise HTTPException(409, "Connection changed; reload before importing") from None


@router.post("/import")
async def import_model(request: Request, body: ImportModelRequest):
    """One bounded, retry-safe item. The UI sequences items and reports partial success."""
    await require_admin_user(request, detail=_ADMIN)
    try:
        profile = await asyncio.to_thread(_connection_profile, body.connection, body.model)
        existing = await asyncio.to_thread(_existing_import, profile)
        if existing:
            return {"status": "existing", "model": existing.public()}
        probe = await test_model(request, SaveModelRequest(config=profile))
        if not probe["ok"]:
            return {"status": "failed", "message": probe["message"]}
        saved = await run_drained_write("Import managed model", _save_import, (HTTPException,), profile, body.connection)
        return {"status": "saved", "model": saved}
    except (OSError, ValueError):
        raise HTTPException(503, "Managed model storage is unavailable") from None


# ── Edits to models declared in config.yaml ────────────────────────────────
# The console edits these too, but the file stays authoritative: an edit is
# stored as a patch beside the managed catalog and folded onto the YAML profile
# when the effective snapshot is built (see ``config_model_overrides``). The
# dialog cannot express a YAML model's ``use:`` adapter, ``extra_body`` or
# reasoning contract, so replacing the record would break the model instead of
# editing it; a patch leaves everything the form does not show untouched.


class ConfigModelSaveRequest(BaseModel):
    """The editable projection of one ``config.yaml`` model."""

    model_config = ConfigDict(extra="forbid")
    config: ConfigModelOverride
    expected_revision: str | None = None


def _config_model(name: str) -> ModelConfig:
    """The file's entry for *name*; 404 when ``config.yaml`` does not declare it."""
    for item in _yaml_models(get_app_config()):
        if item.name == name:
            return item
    raise HTTPException(404, "No config.yaml model has this name")


def _checked_patch(name: str, body: ConfigModelSaveRequest) -> ConfigModelOverride:
    if body.config.name != name:
        raise HTTPException(422, {"code": "model_name_mismatch", "message": "The model name cannot be changed"})
    return body.config


def _save_config_override(name: str, body: ConfigModelSaveRequest) -> dict:
    model = _config_model(name)
    patch = _checked_patch(name, body)
    try:
        saved = ConfigModelOverrideStore().save(patch, expected_revision=body.expected_revision)
    except FileExistsError:
        raise HTTPException(409, "Model changed; reload before saving") from None
    except FileNotFoundError:
        raise HTTPException(404, "Model no longer exists") from None
    except (ValueError, OSError):
        raise HTTPException(503, "Model storage is unavailable") from None
    return config_model_public(effective_config_model(model, saved), saved)


def _save_config_with_failure_logging(name: str, body: ConfigModelSaveRequest):
    try:
        return _save_config_override(name, body)
    except HTTPException as exc:
        if exc.status_code >= 500:
            logger.error("Config model override save failed (HTTP %d)", exc.status_code)
        raise
    except Exception as exc:
        # Storage exceptions can contain credentials; retain only the type.
        logger.error("Config model override save failed (%s)", type(exc).__name__)
        raise


@router.put("/config/{name}")
async def save_config_model(request: Request, name: str, body: ConfigModelSaveRequest):
    """Edit or disable a model declared in ``config.yaml`` (admin-only)."""
    await require_admin_user(request, detail=_ADMIN)
    return await run_drained_write("Save config model override", _save_config_with_failure_logging, (HTTPException,), name, body)


def _reset_config_override(name: str) -> dict:
    model = _config_model(name)
    try:
        ConfigModelOverrideStore().delete(name)
    except FileNotFoundError:
        # No patch, so the file's entry already is the effective model.
        return config_model_public(model, None)
    except (ValueError, OSError):
        raise HTTPException(503, "Model storage is unavailable") from None
    return config_model_public(model, None)


@router.delete("/config/{name}")
async def reset_config_model(request: Request, name: str):
    """Drop every console edit of one ``config.yaml`` model (admin-only).

    Idempotent by design: the console hides the action once nothing is
    overridden, so a second call raced against a reload must not report an error.
    """
    await require_admin_user(request, detail=_ADMIN)
    return await run_drained_write("Reset config model override", _reset_config_override, (HTTPException,), name)


def _config_probe_target(name: str, body: ConfigModelSaveRequest) -> ModelConfig:
    model = _config_model(name)
    patch = _checked_patch(name, body)
    previous = ConfigModelOverrideStore().get(name)
    if body.expected_revision is not None and (previous is None or previous.revision != body.expected_revision):
        raise HTTPException(409, "Model changed; reload before testing")
    return effective_config_model(model, merge_config_patch(previous, patch))


@router.post("/config/{name}/test")
async def test_config_model(request: Request, name: str, body: ConfigModelSaveRequest):
    """Probe a config.yaml model with the draft's edits, without saving them."""
    await require_admin_user(request, detail=_ADMIN)
    try:
        profile = await asyncio.to_thread(_config_probe_target, name, body)
        return await run_config_probe(profile)
    except HTTPException:
        raise
    except Exception as exc:
        # Provider exception strings may contain keys, URLs or response bodies.
        return {"ok": False, "message": "authentication_failed" if getattr(exc, "status_code", None) in (401, 403) else "connection_failed"}
