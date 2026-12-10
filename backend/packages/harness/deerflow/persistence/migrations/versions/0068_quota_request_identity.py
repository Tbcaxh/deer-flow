"""Keep a quota request readable after its account is deleted.

A quota request is the record of "this account asked for this much, an operator
granted it", which is exactly what gets asked about months later — often after
the account itself is gone. The row therefore outlives the account and carries a
snapshot of the applicant's and the decider's address, so the history never has
to render a bare UUID or depend on a join that no longer resolves.

Existing rows are backfilled from ``users`` once, here: without it the history
written before this revision would lose its identity the first time an account
is deleted.
"""

import sqlalchemy as sa
from alembic import op

revision = "0068_quota_request_identity"
down_revision = "0067_user_quota"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("quota_requests", schema=None) as batch_op:
        batch_op.add_column(sa.Column("user_email", sa.String(length=320), nullable=True))
        batch_op.add_column(sa.Column("decided_by_email", sa.String(length=320), nullable=True))

    # One pass over the existing history, before any account can be deleted and
    # take the only copy of these addresses with it.
    op.execute(
        sa.text(
            "UPDATE quota_requests SET user_email = (SELECT users.email FROM users WHERE users.id = quota_requests.user_id) WHERE user_email IS NULL",
        ),
    )
    op.execute(
        sa.text(
            "UPDATE quota_requests SET decided_by_email = (SELECT users.email FROM users WHERE users.id = quota_requests.decided_by) WHERE decided_by_email IS NULL AND decided_by IS NOT NULL",
        ),
    )


def downgrade() -> None:
    with op.batch_alter_table("quota_requests", schema=None) as batch_op:
        batch_op.drop_column("decided_by_email")
        batch_op.drop_column("user_email")
