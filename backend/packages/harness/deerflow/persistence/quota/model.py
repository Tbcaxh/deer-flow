"""ORM model for quota-increase requests.

An operator decides each request once; the row keeps the decision, its author
and the granted amount so "who raised this account's quota, and why" survives
independently of the users row it eventually changed.
"""

from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy import DateTime, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from deerflow.persistence.base import Base


class QuotaRequestRow(Base):
    __tablename__ = "quota_requests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)

    requested_tokens: Mapped[int] = mapped_column(Integer, nullable=False)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)

    # "pending" | "approved" | "rejected"
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")

    granted_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    decided_by: Mapped[str | None] = mapped_column(String(36), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))

    __table_args__ = (
        # The admin inbox reads one status ordered by time; one account's own
        # history reads its rows newest first.
        Index("ix_quota_requests_status_created", "status", "created_at"),
        Index("ix_quota_requests_user_created", "user_id", "created_at"),
    )
