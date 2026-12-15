"""System state storage subpackage.

Holds the ORM model for ``system_state``. The read/write logic lives in the app
layer (``app.gateway.auth.system_state``), the same split the quota package uses:
the harness owns schema, the Gateway owns policy.
"""

from deerflow.persistence.system_state.model import SystemStateRow

__all__ = ["SystemStateRow"]
