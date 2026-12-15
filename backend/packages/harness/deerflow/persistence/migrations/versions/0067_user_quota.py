"""Token quotas: per-account allowance and increase requests.

Two accounting modes, chosen per user:

- ``monthly`` sums the current UTC calendar month and resets by itself at the
  boundary. Nothing is written on reset, so there is no scheduled job and no
  chance of a missed reset drifting the numbers.
- ``total`` sums every run the account ever made; it never resets.

``quota_tokens IS NULL`` means unlimited, so accounts that predate quotas (and
the synthetic internal principals the Gateway creates for channels and the
scheduler) keep working untouched.

Usage is read from the ``runs`` table rather than a separate counter: the run
row is already the record of what was spent, and a second counter could only
disagree with it. The (user_id, created_at) index added with this feature makes
the window sum a range scan.
"""

import sqlalchemy as sa
from alembic import op

from deerflow.persistence.migrations._helpers import safe_add_column, safe_drop_column

revision = "0067_user_quota"
down_revision = "0066_coord_task_list_index"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Idempotent: a legacy DB upgraded through bootstrap gets these columns
    # from the baseline create_all before this revision runs.
    safe_add_column("users", sa.Column("quota_tokens", sa.Integer(), nullable=True))
    safe_add_column("users", sa.Column("quota_period", sa.String(length=16), nullable=False, server_default="monthly"))

    # Guarded like every post-baseline create_table revision: the legacy
    # bootstrap branch backfills baseline tables and may already hold this one
    # when a test seeds the schema from current metadata.
    if not sa.inspect(op.get_bind()).has_table("quota_requests"):
        op.create_table(
            "quota_requests",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("user_id", sa.String(length=36), nullable=False),
            sa.Column("requested_tokens", sa.Integer(), nullable=False),
            sa.Column("reason", sa.Text(), nullable=True),
            sa.Column("status", sa.String(length=16), nullable=False),
            sa.Column("granted_tokens", sa.Integer(), nullable=True),
            sa.Column("decided_by", sa.String(length=36), nullable=True),
            sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.PrimaryKeyConstraint("id"),
        )

    op.create_index("ix_quota_requests_user_id", "quota_requests", ["user_id"], if_not_exists=True)
    op.create_index("ix_quota_requests_status_created", "quota_requests", ["status", "created_at"], if_not_exists=True)
    op.create_index("ix_quota_requests_user_created", "quota_requests", ["user_id", "created_at"], if_not_exists=True)

    # Range scans for the window sum: the single-column user index still has to
    # fetch every row of an account to compare timestamps.
    op.create_index("ix_runs_user_created", "runs", ["user_id", "created_at"], if_not_exists=True)


def downgrade() -> None:
    op.drop_index("ix_runs_user_created", table_name="runs", if_exists=True)
    op.drop_index("ix_quota_requests_user_created", table_name="quota_requests", if_exists=True)
    op.drop_index("ix_quota_requests_status_created", table_name="quota_requests", if_exists=True)
    with op.batch_alter_table("quota_requests", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_quota_requests_user_id"))
    op.drop_table("quota_requests")
    safe_drop_column("users", "quota_period")
    safe_drop_column("users", "quota_tokens")
