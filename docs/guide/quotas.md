# Token Quotas

Per-account token allowances, the operator console that manages them, and the
request/approval flow users use to ask for more.

## What a quota is

`users.quota_tokens` is an allowance; `users.quota_period` is how it is counted.

| `quota_period` | Window | Reset |
| --- | --- | --- |
| `monthly` (default) | The current UTC calendar month | Automatic — the boundary is computed at read time, so there is no reset job to miss |
| `total` | Everything the account ever spent | Never |

`quota_tokens IS NULL` means unlimited and is the state of every account created
before quotas existed. Setting `0` blocks new runs.

Usage is **not** a counter. It is summed from `runs.total_tokens`, the same rows
the usage dashboard reads, so the number an operator acts on and the history a
user sees cannot disagree. Only `runs.operation_kind = 'run'` rows count; the
bookkeeping rows that share the table spend no model tokens.

## Where enforcement happens

`services.start_run_reporting_reuse` calls `quota.enforce_run_quota` after the
thread ownership check. That is the single choke point every run-creation path
flows through — `POST /threads/{id}/runs`, `/runs/stream`, `/runs/wait`, the
stateless `/runs` endpoints, and internal launches from IM channels and the
scheduler. A channel or scheduled run spends its **owner's** allowance, not the
Gateway's.

An exhausted account gets `429` with a structured body:

```json
{"code": "quota_exceeded", "used_tokens": 120000, "quota_tokens": 100000,
 "quota_period": "monthly", "resets_at": "2027-01-01T00:00:00+00:00"}
```

This is an admission check, not a reservation: tokens are known only after a run
finishes, so two concurrent runs can overshoot by roughly one run's worth. The
checker **fails open** — an unknown account (synthetic internal principals) or an
unreadable accounting store admits the run rather than turning a configuration
problem into an outage.

## Endpoints

| Method | Path | Who |
| --- | --- | --- |
| `GET` | `/api/v1/quota/me` | signed-in account |
| `GET` / `POST` | `/api/v1/quota/requests` | signed-in account |
| `GET` | `/api/v1/admin/quotas` | admin — every account plus current-window spend |
| `PUT` | `/api/v1/admin/users/{id}/quota` | admin |
| `GET` | `/api/v1/admin/users/{id}/usage` | admin |
| `POST` | `/api/v1/admin/users` | admin — create an account |
| `POST` | `/api/v1/admin/users/{id}/reset-password` | admin — also bumps `token_version`, so live sessions die |
| `DELETE` | `/api/v1/admin/users/{id}` | admin — the last active admin is protected |
| `GET` | `/api/v1/admin/quota-requests` | admin |
| `POST` | `/api/v1/admin/quota-requests/{id}/decide` | admin |

## Request/approval flow

A user posts a requested amount and an optional reason. One request per account
stays open, so the admin inbox does not inflate when someone taps the button
three times; the earlier open ask is marked `superseded` rather than
overwritten, so the history still shows what was asked before and when. The
inbox reads `status=pending` and sees only the open ask.

Both sides read the same rows: the account sees its own history at
`GET /api/v1/quota/requests`, the operator sees every account's at
`GET /api/v1/admin/quota-requests?status=approved|rejected|superseded|all`. Each
row carries the applicant, the requested and granted amounts, the reason, the
submit time, and — once decided — who decided and when. Applicant and decider
emails are joined at read time, not copied into the row, because an address can
change after the fact.

Approval sets the account's **absolute** allowance (the amount the operator
grants, defaulting to the ask) in the same transaction that records the decision
— a quota is an allowance for a period, not a delta, and replaying deltas is the
only way to answer "how much does this user have" otherwise.

Deleting an account removes its `quota_requests` rows and the account itself, so
the audit trail for that account ends there. Threads, runs and files are
retained: they are the record of what the account did, and destroying them is a
separate, explicit decision.

## UI

`/workspace/admin` (sidebar entry visible to admins) holds the account table,
inline allowance editing, password reset, deletion and the pending-request
inbox. The allowance card at the top of `/workspace/usage` is the user's side:
what is left, when it resets, and the request form.
