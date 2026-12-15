"""Persist the one-way "setup completed" marker.

``POST /api/v1/auth/initialize`` used to be gated by ``count_admin_users() == 0``.
That is a statement about the present, not history: delete the last admin row
(hand edit, restore, bug) and the unauthenticated endpoint is open again, with
only the setup token in the way. A deployment that has produced an administrator
has been initialized, period.

This revision creates ``system_state`` (key/value) and backfills the flag for
deployments that already have an admin. ``app.gateway.auth.system_state`` owns
reads and writes; ``create_first_admin`` writes the flag in the same transaction
that inserts the first admin, so a crash cannot leave an admin the flag does not
know about.
"""

import sqlalchemy as sa
from alembic import op

revision = "0070_system_state"
down_revision = "0069_open_platform_credentials"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if not sa.inspect(op.get_bind()).has_table("system_state"):
        op.create_table(
            "system_state",
            sa.Column("key", sa.String(length=64), nullable=False),
            sa.Column("value", sa.String(length=512), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.PrimaryKeyConstraint("key"),
        )

    # Any deployment that already has an administrator was initialized before
    # the flag existed. CURRENT_TIMESTAMP is understood by both SQLite and
    # PostgreSQL; LIMIT 1 keeps the insert to a single row when several admins
    # exist (the flag is a fact, not a count).
    op.execute(sa.text("INSERT INTO system_state (key, value, updated_at) SELECT 'admin_initialized', '1', CURRENT_TIMESTAMP FROM users WHERE system_role = 'admin' LIMIT 1"))


def downgrade() -> None:
    op.drop_table("system_state")
