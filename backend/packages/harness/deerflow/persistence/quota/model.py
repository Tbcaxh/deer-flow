"""ORM model for quota-increase requests.

An operator decides each request once; the row keeps the decision, its author
and the granted amount so "who raised this account's quota, and why" survives
independently of the users row it eventually changed. Deleting an account does
not delete its requests: the ask and the allowance granted because of it are
the record an operator is asked about later, so the row outlives the account and
carries a snapshot of the addresses instead of relying on a join.
"""

from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy import DateTime, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from deerflow.persistence.base import Base

REQUEST_PENDING = "pending"
REQUEST_APPROVED = "approved"
REQUEST_REJECTED = "rejected"
# A repeat ask replaces the account's open request; the replaced row is kept so
# "what did they ask for before, and when" stays answerable.
REQUEST_SUPERSEDED = "superseded"
# Closed without a decision because the account was deleted. Keeping the status
# out of the inbox stops an unactionable row from sitting there forever.
REQUEST_CANCELLED = "cancelled"


class QuotaRequestRow(Base):
    __tablename__ = "quota_requests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)

    # Who asked and who decided, as of the moment each happened. The console
    # prefers the live address while the account exists; these snapshots keep
    # the audit trail readable once it does not.
    user_email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    decided_by_email: Mapped[str | None] = mapped_column(String(320), nullable=True)

    requested_tokens: Mapped[int] = mapped_column(Integer, nullable=False)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)

    # One of the REQUEST_* constants above.
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=REQUEST_PENDING)

    granted_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    decided_by: Mapped[str | None] = mapped_column(String(36), nullable=True)
    # When the row reached its final state: a decision, or the account's
    # deletion closing an open request.
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))

    __table_args__ = (
        # The admin inbox reads one status ordered by time; one account's own
        # history reads its rows newest first.
        Index("ix_quota_requests_status_created", "status", "created_at"),
        Index("ix_quota_requests_user_created", "user_id", "created_at"),
    )
