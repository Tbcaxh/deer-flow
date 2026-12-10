"""ORM model for per-user open platform credentials (``open_platform_credentials``).

One row per ``(owner_user_id, platform_key)``. The token is stored as
``DEER_FLOW_CREDENTIALS_KEY`` ciphertext; ``token_hint`` keeps the last four
characters in the clear so the settings list can show *which* token is saved
without ever returning a usable secret. ``base_url`` is the platform endpoint
for platforms whose address differs between environments; tools fall back to
their built-in default when it is null.

The primary key deliberately includes ``owner_user_id``: one account's token
must never be readable through another account's settings, which is why these
rows exist at all instead of the single ``~/.pms/token`` file the deployment
used before.
"""

from __future__ import annotations

from sqlalchemy import Double, PrimaryKeyConstraint, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from deerflow.persistence.base import Base

OPEN_PLATFORM_OWNER_LENGTH = 64
OPEN_PLATFORM_KEY_LENGTH = 64
OPEN_PLATFORM_NAME_LENGTH = 120
OPEN_PLATFORM_BASE_URL_LENGTH = 1024
OPEN_PLATFORM_TOKEN_HINT_LENGTH = 16


class OpenPlatformCredentialRow(Base):
    __tablename__ = "open_platform_credentials"

    owner_user_id: Mapped[str] = mapped_column(String(OPEN_PLATFORM_OWNER_LENGTH), nullable=False)
    platform_key: Mapped[str] = mapped_column(String(OPEN_PLATFORM_KEY_LENGTH), nullable=False)
    display_name: Mapped[str] = mapped_column(String(OPEN_PLATFORM_NAME_LENGTH), nullable=False)
    base_url: Mapped[str | None] = mapped_column(String(OPEN_PLATFORM_BASE_URL_LENGTH), nullable=True)
    token_enc: Mapped[str] = mapped_column(Text, nullable=False)
    token_hint: Mapped[str] = mapped_column(String(OPEN_PLATFORM_TOKEN_HINT_LENGTH), nullable=False)
    created_at: Mapped[float] = mapped_column(Double, nullable=False)
    updated_at: Mapped[float] = mapped_column(Double, nullable=False)

    __table_args__ = (PrimaryKeyConstraint("owner_user_id", "platform_key", name="pk_open_platform_credentials"),)
