"""ORM model for deployment-level state that outlives the rows it describes.

Right now it holds one flag: ``admin_initialized``. Whether the deployment has
ever had an administrator is a historical fact, not a query over ``users`` — a
count answers "does an admin exist now", which becomes "no" again if the row is
removed by hand, a restore, or a bug, and that would reopen the unauthenticated
web setup endpoint. A key/value row is monotonic in a way a count never is.
"""

from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy import DateTime, String
from sqlalchemy.orm import Mapped, mapped_column

from deerflow.persistence.base import Base


class SystemStateRow(Base):
    __tablename__ = "system_state"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[str] = mapped_column(String(512), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))
