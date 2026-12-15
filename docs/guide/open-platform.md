# External system credentials

Some skills call an external system on the user's behalf: `pms_*` tools read and
write tasks in PMS, and the same pattern covers any platform that hands out an
API token. Those tokens are **per account**, not per deployment.

## Where a token lives

Settings → **External systems** stores one row per `(account, platform)` in the
`open_platform_credentials` table. The token is encrypted with
`DEER_FLOW_CREDENTIALS_KEY`; the list shows only its last four characters, and the
secret is returned by a separate `GET /api/v1/open-platform/{key}/token` call
that the settings page makes only when the owner clicks "show token". Loading the
list therefore never ships a secret the page does not need.

Each row also carries:

| Field | Meaning |
| --- | --- |
| Platform key | Machine identifier a tool looks up, e.g. `pms`. Lowercase; renaming is allowed and rejected when the account already has that key. |
| Display name | What the settings list shows. |
| Endpoint | Optional base URL. Blank means the tool's built-in default. |

A user can add, edit, re-key and delete platforms; there is no operator view,
because a credential is a personal secret rather than deployment configuration.

## When an account has no token

Tools that need one fail with `ok: false` and a hint pointing at Settings →
External systems. They do **not** fall back to another account's row, and they do
not read the legacy `~/.pms/token` file — that file was shared by every run in
the deployment, so every account acted with the same upstream permissions.

## Which key a tool uses

`pms` is fixed for the PMS tools (`pms_query_tasks`, `pms_get_task`,
`pms_create_task`, `pms_update_task`). A user who wants PMS access creates an
entry with the key `pms` and their own token. Renaming that entry is allowed but
moves it out of the tools' lookup: they then report "not configured" until an
entry named `pms` exists again.

### Confirm PMS writes in chat

For a deployment with the PMS tools registered, set the following in the
operator-owned `config.yaml` to require confirmation for every create or update.
This example leaves other tools on the deployment's existing unreviewed path.

```yaml
hitl_approval:
  enabled: true
  review_unknown_tools: false
  always_ask_tools: [pms_create_task, pms_update_task]
```

`pms_query_tasks` and `pms_get_task` remain available without approval under this
policy. The chat card shows the project, title and submitted fields for a new
task, or the task ID, optional version and proposed new values for an update.
PMS resolves omitted creation defaults at execution time. If an update omits
the version, the existing tool reads it after confirmation. Rich-text values
appear as literal text in the preview.

Confirming resumes the exact pending write using the current account's PMS
credential. Rejecting skips the write. To change a pending write, reject it
and ask for the revised operation in chat. PMS still checks permissions and
validates the write when it receives it.

The manual CLI in `skills/custom/pms/scripts/pms.py` still accepts `--token`,
`PMS_TOKEN`, `PMS_TOKEN_FILE` and `~/.pms/token` for operators debugging outside
the agent. Those paths are not used by the tools the agent calls.

## Storage backend

Credentials need `database.backend: sqlite` or `postgres`; the routes return 503
on a deployment without one. The table is created by the persistence bootstrap at
Gateway startup, so an upgrade needs a Gateway restart and no manual migration.

The key is loaded on first use rather than at startup, because the rows appear at
runtime. A multi-instance deployment must therefore set
`DEER_FLOW_CREDENTIALS_KEY` explicitly: otherwise each instance generates its own
key file and a token saved by one instance cannot be decrypted by the others. The
same constraint applies to personal MCP OAuth connections.
