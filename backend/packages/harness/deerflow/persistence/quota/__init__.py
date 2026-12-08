"""Quota storage subpackage.

Holds the ORM model for ``quota_requests``. The read/write logic lives in the
app layer (``app.gateway.quota``), the same split the user package uses: the
harness owns schema, the Gateway owns policy.
"""

from deerflow.persistence.quota.model import QuotaRequestRow

__all__ = ["QuotaRequestRow"]
