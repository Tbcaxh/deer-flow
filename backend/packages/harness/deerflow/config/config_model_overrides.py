"""Console edits for ``config.yaml`` models, stored beside the managed catalog.

``config.yaml`` stays the deployment's source of truth — it may be a read-only
mount, it carries operator comments, and each model there declares wire details
(``use:`` adapter, ``extra_body``, a reasoning contract) that the console form
cannot express. So an administrator edit is kept as a *patch* here and folded
onto the YAML profile when the effective snapshot is built: the fields the
console shows change, everything the form cannot express keeps working exactly
as written.

A patch also carries ``enabled``. Without an override a YAML model is exactly
what the file says; ``enabled: false`` drops it from the effective snapshot, so
the model leaves selection and resolution the same way a disabled managed model
does, without touching the file a deployment may mount read-only.
"""

from __future__ import annotations

import json
from pathlib import Path
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, SecretStr, ValidationInfo, field_validator

from deerflow.config._boolean_guards import reject_boolean
from deerflow.config.extensions_config import extensions_config_file_lock
from deerflow.config.managed_models import ManagedModel, ManagedModelStore, _lock
from deerflow.config.model_config import ModelConfig

__all__ = [
    "ConfigModelOverride",
    "ConfigModelOverrideStore",
    "apply_config_model_overrides",
    "config_model_public",
    "effective_config_model",
    "merge_config_patch",
]


class ConfigModelOverride(BaseModel):
    """One YAML model's console edits; ``None`` means "keep what the file says".

    A partial record is the point: disabling a model stores only ``enabled``, so
    a later edit of the file still reaches the runtime for every other field.
    """

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    #: The ``config.yaml`` model this patch applies to. Never renamed: the name
    #: is how runs, agents and scheduled tasks refer to the model.
    name: str = Field(min_length=1, max_length=100)
    enabled: bool | None = None
    display_name: str | None = Field(default=None, max_length=100)
    model: str | None = Field(default=None, min_length=1, max_length=200)
    base_url: str | None = Field(default=None, max_length=2048)
    api_key: SecretStr | None = None
    context_window: int | None = Field(default=None, gt=0)
    max_tokens: int | None = Field(default=None, gt=0)
    supports_vision: bool | None = None
    revision: str | None = None

    @field_validator("base_url")
    @classmethod
    def valid_endpoint(cls, value: str | None) -> str | None:
        # Same trim and rejection rules as a managed record: the console accepts
        # a pasted full endpoint either way, and a base URL is still validated.
        return ManagedModel.valid_endpoint(value)

    @field_validator("model")
    @classmethod
    def valid_model_id(cls, value: str | None) -> str | None:
        return None if value is None else ManagedModel.valid_model_id(value)

    @field_validator("api_key")
    @classmethod
    def reject_mask(cls, value: SecretStr | None) -> SecretStr | None:
        return ManagedModel.reject_mask(value)

    @field_validator("context_window", "max_tokens", mode="before")
    @classmethod
    def numeric_capabilities(cls, value: object, info: ValidationInfo) -> object:
        return reject_boolean(value, info, kind="an integer")

    def public(self) -> dict:
        return {**self.model_dump(exclude={"api_key"}), "has_api_key": bool(self.api_key and self.api_key.get_secret_value())}


def merge_config_patch(previous: ConfigModelOverride | None, patch: ConfigModelOverride) -> ConfigModelOverride:
    """Fold *patch* over *previous*: absent fields keep what was stored.

    The console toggles a row by sending *only* ``enabled``, so without this an
    enable/disable would silently drop an earlier display name or endpoint. To
    drop every stored field the caller resets the override instead. A key that is
    present wins even when empty: empty means "drop the stored key and fall back
    to the file".
    """
    if previous is None:
        return patch
    carried = {key: value for key, value in patch.model_dump(exclude={"api_key", "revision"}).items() if value is not None and key != "name"}
    merged = previous.model_copy(update=carried)
    if patch.api_key is not None:
        merged = merged.model_copy(update={"api_key": patch.api_key if patch.api_key.get_secret_value() else None})
    return merged


class ConfigModelOverrideStore(ManagedModelStore):
    """Patches for ``config.yaml`` models, in the managed catalog's directory.

    Sharing the directory and key file keeps one backup (and one key) covering
    every model an administrator owns, and reuses the encryption, atomic write
    and cross-process lock the managed catalog already relies on.
    """

    def __init__(self, path: Path | None = None, key_path: Path | None = None):
        managed = ManagedModelStore()
        super().__init__(path=path if path is not None else managed.path.with_name("config-overrides.enc"), key_path=key_path if key_path is not None else managed.key_path)

    def list(self) -> list[ConfigModelOverride]:
        if not self.path.exists():
            return []
        try:
            raw = json.loads(self._cipher().decrypt(self.path.read_bytes()))
            return [ConfigModelOverride.model_validate(item) for item in raw]
        except Exception:
            # Never include provider secrets or decrypted validation inputs.
            raise ValueError("Cannot read config model overrides; check the catalog and encryption key") from None

    def get(self, name: str) -> ConfigModelOverride | None:
        return next((item for item in self.list() if item.name == name), None)

    def save(self, patch: ConfigModelOverride, *, expected_revision: str | None) -> ConfigModelOverride:
        """Store *patch*, merged over the stored one.

        A blank key means "keep the saved key" (the dialog cannot show it) and an
        empty key clears the override so the model falls back to the file's key;
        to drop every stored field, the caller resets the override.
        """
        with _lock, extensions_config_file_lock(self.path):
            records = self.list()
            previous = next((item for item in records if item.name == patch.name), None)
            if previous is None and expected_revision is not None:
                raise FileNotFoundError("Override no longer exists")
            if previous is not None and (expected_revision is None or previous.revision != expected_revision):
                raise FileExistsError("Model changed or already exists; reload before saving")
            patch = merge_config_patch(previous, patch)
            if patch.api_key is not None and not patch.api_key.get_secret_value():
                patch = patch.model_copy(update={"api_key": None})
            saved = patch.model_copy(update={"revision": uuid4().hex})
            records = [saved if item.name == saved.name else item for item in records] if previous else [*records, saved]
            payload = [{**item.model_dump(exclude={"api_key"}), "api_key": item.api_key.get_secret_value() if item.api_key else None} for item in records]
            cipher = self._cipher(create=True)
            self._write(self.path, cipher.encrypt(json.dumps(payload).encode("utf-8")))
            return saved


def effective_config_model(model: ModelConfig, patch: ConfigModelOverride) -> ModelConfig:
    """Apply *patch* onto a YAML profile, leaving every untouched field alone.

    Built by re-validation rather than ``model_copy(update=...)`` because
    ``api_base`` / ``max_tokens`` are declared by ``extra="allow"``: a copied
    attribute would live outside ``__pydantic_extra__`` and stop appearing in a
    dump, so the value would silently vanish the next time the config is
    serialized.
    """
    updates: dict[str, object] = {}
    if patch.display_name is not None:
        updates["display_name"] = patch.display_name
    if patch.model is not None:
        updates["model"] = patch.model
    if patch.base_url is not None:
        updates["api_base"] = patch.base_url
    if patch.api_key is not None and patch.api_key.get_secret_value():
        updates["api_key"] = patch.api_key.get_secret_value()
    if patch.context_window is not None:
        updates["context_window"] = patch.context_window
    if patch.max_tokens is not None:
        updates["max_tokens"] = patch.max_tokens
    if patch.supports_vision is not None:
        updates["supports_vision"] = patch.supports_vision
    if not updates:
        return model
    return ModelConfig.model_validate({**model.model_dump(), **updates})


def apply_config_model_overrides(models: list[ModelConfig], patches: list[ConfigModelOverride]) -> tuple[list[ModelConfig], set[str]]:
    """Fold *patches* onto *models*; return the effective list and patched names.

    The returned names are every model a patch touched, including the ones
    dropped because they were disabled: the snapshot's name index needs to know
    that the file's entry no longer stands.
    """
    if not patches:
        return list(models), set()
    by_name = {patch.name: patch for patch in patches}
    effective: list[ModelConfig] = []
    patched_names: set[str] = set()
    for model in models:
        patch = by_name.get(model.name)
        if patch is None:
            effective.append(model)
            continue
        patched_names.add(model.name)
        if patch.enabled is False:
            continue
        effective.append(effective_config_model(model, patch))
    return effective, patched_names


def config_model_public(model: ModelConfig, patch: ConfigModelOverride | None) -> dict:
    """One console row for a YAML model: effective values plus the edit state.

    ``revision`` is the optimistic-concurrency token of the stored patch, so the
    console can send back exactly the version it edited; ``None`` means no patch
    exists yet and the next save creates one.
    """
    return {
        "name": model.name,
        "display_name": model.display_name or model.name,
        "model": model.model,
        "source": "config",
        "provider": "config",
        "base_url": getattr(model, "api_base", None),
        "has_api_key": bool(getattr(model, "api_key", None)),
        "context_window": model.context_window,
        "max_tokens": getattr(model, "max_tokens", None),
        "supports_vision": model.supports_vision,
        # A model the file declares is on unless a patch turned it off; a patch
        # that only edits a field leaves `enabled` unset and the model running.
        "enabled": True if patch is None or patch.enabled is None else patch.enabled,
        "editable": True,
        "overridden": patch is not None,
        "revision": patch.revision if patch is not None else None,
    }
