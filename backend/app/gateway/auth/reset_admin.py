"""Host-side recovery for the administrator account.

Usage:
    python -m app.gateway.auth.reset_admin
    python -m app.gateway.auth.reset_admin --email admin@example.com
    python -m app.gateway.auth.reset_admin --create --email admin@example.com

``--create`` mints an admin when the deployment has none. That is the recovery
path for a database that lost its administrators (hand edits, a restore, a
failed migration): once the first admin exists, web setup stays closed, so
regaining access requires a shell on the host — which is exactly the authority
this CLI assumes.

Without ``--create`` the password of an existing admin is reset and the account
is re-enabled if it had been disabled: a valid password for a suspended account
would leave the operator still locked out.

Writes the new password to ``.deerflow/admin_initial_credentials.txt``
(mode 0600) instead of printing it, so CI / log aggregators never see
the cleartext secret.
"""

from __future__ import annotations

import argparse
import asyncio
import secrets
import sys

from sqlalchemy import select

from app.gateway.auth.credential_file import write_initial_credentials
from app.gateway.auth.models import User
from app.gateway.auth.password import hash_password
from app.gateway.auth.repositories.sqlite import SQLiteUserRepository
from deerflow.persistence.user.model import UserRow


async def _create_admin(repo: SQLiteUserRepository, email: str) -> int:
    """Create the first admin. Succeeds only while the deployment has none."""
    password = secrets.token_urlsafe(16)
    try:
        user = await repo.create_first_admin(User(email=email, password_hash=hash_password(password), system_role="admin", needs_setup=True))
    except ValueError:
        print(f"Error: '{email}' is already registered. Pass an address that is not in use.", file=sys.stderr)
        return 1

    if user is None:
        # Not an error the operator can fix here: an admin exists, so web setup
        # is closed by design. Point at the reset path instead of silently
        # handing out a second administrator.
        print("Error: an admin already exists; run this command without --create to reset that account.", file=sys.stderr)
        return 1

    cred_path = write_initial_credentials(user.email, password, label="created")
    print(f"Admin created: {user.email}")
    print(f"Credentials written to: {cred_path} (mode 0600)")
    print("Next login will require setup (new email + password).")
    return 0


async def _reset_admin(repo: SQLiteUserRepository, user: User) -> int:
    """Give *user* a fresh one-time password and hand the account back usable."""
    new_password = secrets.token_urlsafe(16)
    user.password_hash = hash_password(new_password)
    user.token_version += 1
    user.needs_setup = True
    await repo.update_user(user)

    # A suspended account cannot log in however fresh its password is, so
    # recovery ends with the account usable. ``update_user`` mirrors
    # ``disabled`` from the row on purpose; the lifecycle writer owns it.
    if user.disabled:
        await repo.set_disabled(str(user.id), False)
        print("Account was disabled; re-enabled so the new password works.")

    cred_path = write_initial_credentials(user.email, new_password, label="reset")
    print(f"Password reset for: {user.email}")
    print(f"Credentials written to: {cred_path} (mode 0600)")
    print("Next login will require setup (new email + password).")
    return 0


async def _run(email: str | None, *, create: bool = False) -> int:
    from deerflow.config import get_app_config
    from deerflow.persistence.engine import (
        close_engine,
        get_session_factory,
        init_engine_from_config,
    )

    config = get_app_config()
    await init_engine_from_config(config.database)
    try:
        sf = get_session_factory()
        if sf is None:
            print("Error: persistence engine not available (check config.database).", file=sys.stderr)
            return 1

        repo = SQLiteUserRepository(sf)

        if create:
            if not email:
                print("Error: --create needs --email to know which address to register.", file=sys.stderr)
                return 2
            return await _create_admin(repo, email)

        if email:
            user = await repo.get_user_by_email(email)
        else:
            # Find first admin via direct SELECT — repository does not
            # expose a "first admin" helper and we do not want to add
            # one just for this CLI.
            async with sf() as session:
                stmt = select(UserRow).where(UserRow.system_role == "admin").limit(1)
                row = (await session.execute(stmt)).scalar_one_or_none()
            if row is None:
                user = None
            else:
                user = await repo.get_user_by_id(row.id)

        if user is None:
            if email:
                print(f"Error: user '{email}' not found. Pass --create to register a new admin.", file=sys.stderr)
            else:
                print("Error: no admin user found. Pass --create --email <address> to register one.", file=sys.stderr)
            return 1

        return await _reset_admin(repo, user)
    finally:
        await close_engine()


def main() -> None:
    parser = argparse.ArgumentParser(description="Reset an admin password, or create the admin when none exists")
    parser.add_argument("--email", help="Admin email (default: first admin found)")
    parser.add_argument(
        "--create",
        action="store_true",
        help="Register a new admin when the deployment has none (the recovery path after the administrators were lost). Requires --email.",
    )
    args = parser.parse_args()

    exit_code = asyncio.run(_run(args.email, create=args.create))
    sys.exit(exit_code)


if __name__ == "__main__":
    main()
