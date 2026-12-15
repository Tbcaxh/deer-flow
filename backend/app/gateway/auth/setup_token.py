"""The one-time token that proves a caller may create the first admin.

``POST /api/v1/auth/initialize`` is unauthenticated by necessity — there is no
account to authenticate with yet. Without a shared secret the endpoint is
first-come-first-served: on a fresh deployment, whoever reaches the port before
the operator finishes the setup page becomes the administrator. Binding the
listener to loopback hides that window on a laptop but not on a server, and
publishing a port is one environment variable away (``BIND_HOST=0.0.0.0``).

The token closes the window the way Jenkins and Grafana do: the server mints a
secret on the machine it runs on, and the person doing the install reads it from
there. Only the holder can claim the admin account.

Resolution order:

- ``DEER_FLOW_SETUP_TOKEN`` — an operator-pinned value for containers, IaC and
  multi-replica deployments, where reading a file off one replica would not
  work for another. It also keeps tests off the disk.
- ``{base_dir}/setup_token.txt`` — minted on first need, created 0600, and
  **deleted once the first admin exists**. A restored or copied database is
  therefore not claimable with a token someone read months ago.

The token is never logged: ``ensure_token`` returns the path so callers can log
where to look rather than the secret (the same rule as
``credential_file.write_initial_credentials``).
"""

from __future__ import annotations

import logging
import os
import secrets
from pathlib import Path

from app.gateway.auth.credential_file import write_private_text
from deerflow.config import paths

logger = logging.getLogger(__name__)

# Name of the environment variable an operator can pin the token with.
SETUP_TOKEN_ENV = "DEER_FLOW_SETUP_TOKEN"

_TOKEN_FILENAME = "setup_token.txt"


def _token_path() -> Path:
    """Where the minted token lives. A function so tests can redirect it."""
    return paths.get_paths().base_dir / _TOKEN_FILENAME


def _read_token_file(path: Path) -> str | None:
    try:
        token = path.read_text(encoding="utf-8").strip()
    except FileNotFoundError:
        return None
    return token or None


def ensure_token() -> tuple[str, Path | None]:
    """Return the current setup token, minting one if the host has none yet.

    Returns ``(token, path)``; ``path`` is ``None`` when the token came from the
    environment. Idempotent: an existing file is reused, so a restart does not
    invalidate the token an operator already copied out.
    """
    pinned = os.environ.get(SETUP_TOKEN_ENV)
    if pinned:
        return pinned, None

    path = _token_path()
    existing = _read_token_file(path)
    if existing is not None:
        return existing, path

    token = secrets.token_urlsafe(32)
    write_private_text(path, token + "\n")
    logger.warning("First-boot setup token written to %s (mode 0600). It is required to create the first admin account.", path)
    return token, path


def token_matches(candidate: str | None) -> bool:
    """Constant-time check of a caller-supplied token.

    Resolves (and mints) the expected token first: a wrong attempt must still
    leave the file behind, otherwise the operator has nothing to read after a
    mistyped first try. Empty and missing candidates never match.
    """
    if not candidate:
        return False
    expected, _ = ensure_token()
    return secrets.compare_digest(candidate.encode("utf-8"), expected.encode("utf-8"))


def discard_token() -> None:
    """Remove the minted token now that it can no longer be used.

    Called after the first admin exists. A pinned environment token is left
    alone — the process cannot rewrite its own environment, and the endpoint
    already refuses to initialise twice.
    """
    path = _token_path()
    try:
        path.unlink()
    except FileNotFoundError:
        return
    except OSError:
        # The admin is already created; failing the response over a file the
        # process cannot remove would report a false failure to the operator.
        logger.warning("Could not remove the spent setup token at %s", path, exc_info=True)
        return
    logger.info("Setup token removed from %s: the deployment now has an administrator.", path)
