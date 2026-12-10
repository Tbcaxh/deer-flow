"""Read and write the account's own credentials for external open platforms.

Why this exists: the deployment used to hold one token in ``~/.pms/token`` and
every agent run read it, so every account acted with the same upstream
permissions. A credential row is keyed by ``(owner_user_id, platform_key)`` and
is read with the run's effective user id, so one account's token is never used
by another account's tool call.

Synchronous on purpose: the consumer is a LangChain tool that runs on whichever
thread or loop the graph schedules, the same reason
``deerflow.mcp.oauth_store`` opens the shared sync engine.

An account with no row gets :class:`CredentialNotFound`, never another user's
token and never the retired deployment file. Callers turn that into a "configure
it in Settings" answer instead of a 401 from the platform.
"""

from __future__ import annotations

import re
import time

from sqlalchemy import delete as sql_delete
from sqlalchemy import select

from deerflow.config.credentials_key import CredentialsDecryptError, get_credentials_cipher
from deerflow.persistence.open_platform.model import OpenPlatformCredentialRow

#: Platform keys reach a tool by name, so they stay lowercase and machine-safe.
PLATFORM_KEY_PATTERN = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")

#: Characters of the token kept in the clear for the settings list.
TOKEN_HINT_VISIBLE = 4


class OpenPlatformError(RuntimeError):
    """Base class for credential failures a caller can turn into a message."""


class OpenPlatformUnavailable(OpenPlatformError):
    """No SQL database is configured, so credentials cannot be stored."""


class PlatformKeyInvalid(OpenPlatformError, ValueError):
    """The key is not a lowercase, machine-safe identifier."""


class PlatformAlreadyExists(OpenPlatformError, ValueError):
    """A credential for this key already exists and the caller asked to create."""


class CredentialNotFound(OpenPlatformError, LookupError):
    """The account has no usable credential for this platform."""


class CredentialUnreadable(CredentialNotFound):
    """A row exists but cannot be decrypted with the configured credentials key."""


def normalize_platform_key(raw: str) -> str:
    """Lowercase and validate a platform key, or raise :class:`PlatformKeyInvalid`."""
    key = (raw or "").strip().lower()
    if not PLATFORM_KEY_PATTERN.fullmatch(key):
        raise PlatformKeyInvalid("平台标识只能用小写字母、数字、下划线和连字符，且以字母或数字开头（最长 64 个字符）")
    return key


def normalize_base_url(raw: str | None) -> str | None:
    """Trim a base URL, reject anything that is not http(s), and drop a trailing slash."""
    value = (raw or "").strip().rstrip("/")
    if not value:
        return None
    if not value.startswith(("http://", "https://")):
        raise OpenPlatformError("接口地址必须以 http:// 或 https:// 开头")
    return value


def _token_hint(token: str) -> str:
    stripped = token.strip()
    return stripped[-TOKEN_HINT_VISIBLE:] if len(stripped) > TOKEN_HINT_VISIBLE else ""


def _sessionmaker():
    """The shared synchronous session factory, or :class:`OpenPlatformUnavailable`."""
    from deerflow.config.app_config import get_app_config
    from deerflow.persistence.agents.sql import get_sync_sessionmaker

    database = getattr(get_app_config(), "database", None)
    if getattr(database, "backend", None) not in ("sqlite", "postgres"):
        raise OpenPlatformUnavailable("开放式平台的凭证需要 SQLite 或 PostgreSQL 数据库")
    return get_sync_sessionmaker(database.app_sync_sqlalchemy_url)


def _summary(row: OpenPlatformCredentialRow) -> dict:
    """The payload the settings list renders; the token itself never leaves the server."""
    return {
        "platform_key": row.platform_key,
        "display_name": row.display_name,
        "base_url": row.base_url,
        "token_hint": row.token_hint,
        "created_at": row.created_at,
        "updated_at": row.updated_at,
    }


def _find(session, owner_user_id: str, platform_key: str) -> OpenPlatformCredentialRow | None:
    return session.execute(
        select(OpenPlatformCredentialRow).where(
            OpenPlatformCredentialRow.owner_user_id == owner_user_id,
            OpenPlatformCredentialRow.platform_key == platform_key,
        )
    ).scalar_one_or_none()


def list_credentials(owner_user_id: str) -> list[dict]:
    """Every credential summary this account owns, ordered by platform key."""
    Session = _sessionmaker()
    with Session() as session:
        rows = session.execute(select(OpenPlatformCredentialRow).where(OpenPlatformCredentialRow.owner_user_id == owner_user_id).order_by(OpenPlatformCredentialRow.platform_key)).scalars().all()
        return [_summary(row) for row in rows]


def save_credential(
    owner_user_id: str,
    platform_key: str,
    *,
    display_name: str,
    base_url: str | None,
    token: str | None,
    create_only: bool = False,
    new_platform_key: str | None = None,
) -> dict:
    """Insert or update one credential.

    ``token=None`` keeps the stored token, which is what the edit form sends when
    the user leaves the field untouched. ``create_only`` makes a taken key a
    conflict instead of an update, so "Add platform" cannot silently overwrite a
    configured token.

    ``new_platform_key`` renames an existing row in the same transaction. The key
    is the lookup name tools use, so the caller validates the move first: renaming
    onto a key the account already owns is a conflict, not a merge.
    """
    key = normalize_platform_key(platform_key)
    target_key = normalize_platform_key(new_platform_key) if new_platform_key else key
    name = (display_name or "").strip()
    if not name:
        raise OpenPlatformError("平台名称不能为空")
    url = normalize_base_url(base_url)
    new_token = token.strip() if token else None

    Session = _sessionmaker()
    now = time.time()
    with Session() as session:
        row = _find(session, owner_user_id, key)
        if row is None:
            if new_token is None:
                raise OpenPlatformError("新建平台需要填写 Token")
            row = OpenPlatformCredentialRow(
                owner_user_id=owner_user_id,
                platform_key=key,
                display_name=name,
                base_url=url,
                token_enc=get_credentials_cipher().encrypt_text(new_token),
                token_hint=_token_hint(new_token),
                created_at=now,
                updated_at=now,
            )
            session.add(row)
        else:
            if create_only:
                raise PlatformAlreadyExists(f"平台标识 {key} 已存在")
            row.display_name = name
            row.base_url = url
            if target_key != key:
                if _find(session, owner_user_id, target_key) is not None:
                    raise PlatformAlreadyExists(f"平台标识 {target_key} 已存在")
                row.platform_key = target_key
            if new_token is not None:
                row.token_enc = get_credentials_cipher().encrypt_text(new_token)
                row.token_hint = _token_hint(new_token)
            row.updated_at = now
        session.commit()
        session.refresh(row)
        return _summary(row)


def delete_credential(owner_user_id: str, platform_key: str) -> bool:
    """Remove one credential; ``False`` when the account had none."""
    key = normalize_platform_key(platform_key)
    Session = _sessionmaker()
    with Session() as session:
        result = session.execute(
            sql_delete(OpenPlatformCredentialRow).where(
                OpenPlatformCredentialRow.owner_user_id == owner_user_id,
                OpenPlatformCredentialRow.platform_key == key,
            )
        )
        session.commit()
        return bool(result.rowcount)


def load_credential(owner_user_id: str, platform_key: str) -> dict:
    """The account's decrypted credential, or :class:`CredentialNotFound`.

    Raises :class:`CredentialUnreadable` when a row exists but the configured
    credentials key cannot decrypt it: the caller must ask the user to re-enter
    the token rather than fall back to anything shared.
    """
    key = normalize_platform_key(platform_key)
    Session = _sessionmaker()
    with Session() as session:
        row = _find(session, owner_user_id, key)
        if row is None:
            raise CredentialNotFound(f"未配置平台 {key} 的 Token")
        try:
            token = get_credentials_cipher().decrypt_text(row.token_enc)
        except CredentialsDecryptError as exc:
            raise CredentialUnreadable(f"平台 {key} 的 Token 无法解密，请在设置中重新填写") from exc
        return {
            "platform_key": row.platform_key,
            "display_name": row.display_name,
            "base_url": row.base_url,
            "token": token,
        }
