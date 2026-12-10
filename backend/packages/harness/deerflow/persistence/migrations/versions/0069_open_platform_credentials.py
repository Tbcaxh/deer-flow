"""Per-user open platform credentials.

Revision ID: 0069_open_platform_credentials
Revises: 0068_quota_request_identity

Creates ``open_platform_credentials``: one row per ``(owner_user_id,
platform_key)`` holding a display name, an optional base URL and the platform
token as ``DEER_FLOW_CREDENTIALS_KEY`` ciphertext plus a four-character hint.
The deployment previously read a single token from ``~/.pms/token`` for every
account; that file is not migrated here because it has no owner, so each account
starts unconfigured and is asked to add its own token.

The table is guarded with a fresh inspector in both directions: an empty
database built with ``create_all`` already has it, and a downgrade after the
table is gone must still move the version row.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0069_open_platform_credentials"
down_revision: str | Sequence[str] | None = "0068_quota_request_identity"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "open_platform_credentials"


def _has_table() -> bool:
    return sa.inspect(op.get_bind()).has_table(_TABLE)


def upgrade() -> None:
    if _has_table():
        return
    op.create_table(
        _TABLE,
        sa.Column("owner_user_id", sa.String(length=64), nullable=False),
        sa.Column("platform_key", sa.String(length=64), nullable=False),
        sa.Column("display_name", sa.String(length=120), nullable=False),
        sa.Column("base_url", sa.String(length=1024), nullable=True),
        sa.Column("token_enc", sa.Text(), nullable=False),
        sa.Column("token_hint", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.Double(), nullable=False),
        sa.Column("updated_at", sa.Double(), nullable=False),
        sa.PrimaryKeyConstraint("owner_user_id", "platform_key", name="pk_open_platform_credentials"),
    )


def downgrade() -> None:
    if _has_table():
        op.drop_table(_TABLE)
