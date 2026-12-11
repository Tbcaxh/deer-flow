"""Per-user model profiles, private to one account.

A personal catalog mirrors the administrator catalog's wire format and
encryption, but it is scoped to a single account: one encrypted file per user,
all sharing one key file, merged into a *request-scoped* ``AppConfig`` snapshot
instead of globally. Nothing here touches ``get_app_config()``, because that
cache is process-wide and would leak one account's models into another's run.

Names carry the ``personal-`` prefix so they can never shadow a ``config.yaml``
profile or an administrator-managed model, and the owner is derived from the
path rather than from the name.
"""

from __future__ import annotations

import hashlib
import ipaddress
import logging
import socket
import threading
from pathlib import Path
from urllib.parse import urlsplit

from deerflow.config.file_signature import get_config_signature
from deerflow.config.managed_models import ManagedModel, ManagedModelStore
from deerflow.config.model_config import ModelConfig
from deerflow.config.runtime_paths import runtime_home

logger = logging.getLogger(__name__)

#: Every user-created model name starts with this prefix.
PERSONAL_MODEL_NAME_PREFIX = "personal-"

_lock = threading.RLock()
# user_id -> (signature, [ModelConfig])
_cache: dict[str, tuple[tuple, list[ModelConfig]]] = {}


def personal_models_root() -> Path:
    return runtime_home() / "personal-models"


def _user_key(user_id: str) -> str:
    """A stable, non-guessable directory name for one account.

    Hashing keeps an untrusted id from becoming a path segment (``..``) and keeps
    the email-like ids some deployments use out of directory listings.
    """
    return hashlib.sha256(user_id.encode("utf-8")).hexdigest()[:32]


class PersonalModelStore(ManagedModelStore):
    """One account's encrypted catalog, sharing the personal key file."""

    def __init__(self, user_id: str):
        root = personal_models_root()
        super().__init__(path=root / _user_key(user_id) / "catalog.enc", key_path=root / "key")


def _records(store: PersonalModelStore) -> list[ManagedModel]:
    """Read the catalog, treating an unreachable file as empty.

    A corrupt or unreadable personal catalog must not break chat for its owner:
    the merge path degrades to the shared models, while the management endpoint
    surfaces the failure so the user knows their own models are unavailable.
    """
    try:
        return store.list()
    except Exception:
        logger.warning("Cannot read a personal model catalog", exc_info=True)
        return []


def list_records(user_id: str | None) -> list[ManagedModel]:
    """Raw records for management endpoints; raises when the catalog is broken."""
    if not user_id:
        return []
    return PersonalModelStore(user_id).list()


def enabled_model_configs(user_id: str | None) -> list[ModelConfig]:
    """Enabled personal models as runtime profiles, cached by file signature."""
    if not user_id:
        return []
    store = PersonalModelStore(user_id)
    signature = (str(store.path), get_config_signature(store.path), get_config_signature(store.key_path))
    with _lock:
        cached = _cache.get(user_id)
        if cached is not None and cached[0] == signature:
            return list(cached[1])
    configs: list[ModelConfig] = []
    for record in _records(store):
        if not record.enabled or not record.name.startswith(PERSONAL_MODEL_NAME_PREFIX):
            continue
        try:
            configs.append(record.runtime_config())
        except Exception:
            # An unusable record (missing key, bad capability override) is
            # skipped rather than breaking every request for its owner.
            logger.warning("Skipping an unusable personal model record", exc_info=True)
    with _lock:
        _cache[user_id] = (signature, configs)
    return list(configs)


def personal_model_names(user_id: str | None) -> set[str]:
    return {config.name for config in enabled_model_configs(user_id)}


def is_personal_model_name(user_id: str | None, name: str | None) -> bool:
    if not user_id or not name or not name.startswith(PERSONAL_MODEL_NAME_PREFIX):
        return False
    return name in personal_model_names(user_id)


def merge_personal_models(config, user_id: str | None):
    """Return a request-scoped snapshot that adds the caller's own models.

    The shared models keep their order and win any name collision, so an
    administrator's catalog always outranks a personal entry. The input snapshot
    is never mutated: a run that already started keeps what it was given.
    """
    personal = enabled_model_configs(user_id)
    if not personal:
        return config
    taken = {item.name for item in config.models}
    personal = [item for item in personal if item.name not in taken]
    if not personal:
        return config
    result = config.model_copy(update={"models": [*config.models, *personal]})
    result._models_by_name = {**config._models_by_name, **{item.name: item for item in personal}}
    result._personal_model_names = {item.name for item in personal}
    return result


# ── Outbound endpoint policy for a user-supplied base URL ───────────────────

#: Hostnames that mean "this machine" regardless of what DNS says.
_BLOCKED_HOSTNAMES = frozenset(
    {
        "localhost",
        "localhost.localdomain",
        "ip6-localhost",
        "metadata",
        "metadata.google.internal",
        "instance-data",
    }
)


def _address_allowed(address: str) -> bool:
    try:
        parsed = ipaddress.ip_address(address.split("%", 1)[0])
    except ValueError:
        return False
    # Loopback, link-local (including the 169.254.169.254 metadata service),
    # multicast, reserved and unspecified targets are the host or its link, never
    # a model provider. RFC1918 stays allowed on purpose: an operator's own
    # OpenAI-compatible gateway routinely lives there, and this deployment's does.
    return not (parsed.is_loopback or parsed.is_link_local or parsed.is_multicast or parsed.is_reserved or parsed.is_unspecified)


def endpoint_is_public(base_url: str) -> bool:
    """Whether a user-supplied endpoint can be a remote model provider.

    The gateway guide restricts arbitrary endpoints to trusted administrators,
    because such an endpoint can address a host on the operator's network. This
    surface opens the power to every account and keeps the sharp edge off it: a
    target may not be this machine or its link-local neighbourhood, so a user
    cannot aim the Gateway at itself or at a cloud metadata endpoint. A hostile
    DNS answer that changes between this check and the request is not covered;
    the operator can still withdraw the surface entirely.
    """
    try:
        host = urlsplit(base_url).hostname
    except ValueError:
        return False
    if not host:
        return False
    lowered = host.lower().rstrip(".")
    if lowered in _BLOCKED_HOSTNAMES:
        return False
    try:
        literal = ipaddress.ip_address(lowered)
    except ValueError:
        literal = None
    if literal is not None:
        return _address_allowed(str(literal))
    try:
        infos = socket.getaddrinfo(lowered, None, proto=socket.IPPROTO_TCP)
    except OSError:
        # Unresolvable now: the save is still honest to reject, because a
        # connection test would fail the same way.
        return False
    addresses = {info[4][0] for info in infos}
    return bool(addresses) and all(_address_allowed(address) for address in addresses)
