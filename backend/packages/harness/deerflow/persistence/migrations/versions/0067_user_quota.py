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

revision = "0067_user_quota"
down_revision = "0066_coord_task_list_index"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.add_column(sa.Column("quota_tokens", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("quota_period", sa.String(length=16), nullable=False, server_default="monthly"))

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
    with op.batch_alter_table("quota_requests", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_quota_requests_user_id"), ["user_id"], unique=False)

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
    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.drop_column("quota_period")
        batch_op.drop_column("quota_tokens")
