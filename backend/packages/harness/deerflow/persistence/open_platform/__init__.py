"""Storage for per-user open platform credentials.

Holds the ORM model for ``open_platform_credentials``. The read/write logic
lives in ``deerflow.open_platform.store`` because the agent tools that consume a
credential run inside the harness, not only in the Gateway.
"""
