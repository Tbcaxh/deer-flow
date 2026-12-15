"""The one-way "this deployment has been initialized" marker.

Web setup (``POST /api/v1/auth/initialize``) is unauthenticated by necessity.
Gating it on ``count_admin_users() == 0`` answers "is there an administrator
*right now*", and that answer flips back to zero whenever the last admin row
disappears — a hand edit, a restore, or a bug. The endpoint would then reopen,
and the only thing standing between the port and a new first-come admin would
be the setup token.

Persisting the fact that setup already happened makes it monotonic: once an
admin has existed, the web door stays shut for good. Losing every administrator
becomes an operational problem solved from the host with
``python -m app.gateway.auth.reset_admin --create --email <address>``, not a
state that silently re-arms an unauthenticated endpoint.

The flag is written in the same transaction that inserts the first admin
(``create_first_admin``), so a crash cannot leave an admin the flag does not
know about. It is stored in the application database, so it travels with a
backup: restoring a snapshot restores the decision too.
"""

from __future__ import annotations

import logging

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from deerflow.persistence.system_state.model import SystemStateRow
from deerflow.persistence.user.model import UserRow

logger = logging.getLogger(__name__)

INITIALIZED_KEY = "admin_initialized"
_INITIALIZED_VALUE = "1"


async def mark_initialized(session: AsyncSession) -> bool:
    """Record initialization on *session*'s transaction; return True if it wrote.

    The caller owns the transaction, so the write commits or rolls back with
    the admin row it accompanies. Callers already hold the serialized claim
    lock (see ``create_first_admin``), which is why a plain read-then-insert is
    enough here.
    """
    existing = await session.scalar(select(SystemStateRow.key).where(SystemStateRow.key == INITIALIZED_KEY))
    if existing is not None:
        return False
    session.add(SystemStateRow(key=INITIALIZED_KEY, value=_INITIALIZED_VALUE))
    return True


async def is_initialized() -> bool:
    """Whether this deployment has ever had an administrator.

    Reads the persisted flag. A database created before the flag existed — or
    one an operator seeded an admin into by hand — answers from the admin count
    once and is healed by writing the flag, so a caller cannot tell the
    difference and the next read is monotonic.
    """
    from deerflow.persistence.engine import get_session_factory

    sf = get_session_factory()
    if sf is None:
        return False

    async with sf() as session:
        flag = await session.scalar(select(SystemStateRow.value).where(SystemStateRow.key == INITIALIZED_KEY))
        if flag is not None:
            return True

        has_admin = await session.scalar(select(UserRow.id).where(UserRow.system_role == "admin").limit(1))
        if has_admin is None:
            return False

        session.add(SystemStateRow(key=INITIALIZED_KEY, value=_INITIALIZED_VALUE))
        try:
            await session.commit()
        except Exception:
            # A concurrent reader healing the same row must not turn a true
            # answer into an error; the flag is written either way.
            await session.rollback()
            logger.debug("Could not persist %s during read; another writer likely won", INITIALIZED_KEY, exc_info=True)
        return True
