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
`GET /api/v1/admin/quota-requests?status=approved|rejected|superseded|cancelled|all`.
Each row carries the applicant, the requested amount, the granted increment, the
reason, the submit time, and — once decided — who decided and when. Live emails
win while an account exists; the snapshot on the row answers for accounts deleted
afterwards, so the history never renders a bare UUID.

`created_at` and `decided_at` leave as ISO 8601 **with an explicit offset**
(`2026-12-11T07:57:49+00:00`), always UTC. SQLite drops `tzinfo` on read, so a
stamp emitted as a bare wall clock would be parsed by a browser as its own local
time — an operator at UTC+08:00 would read an ask made minutes earlier as
"07:57" instead of "15:57". Keep the offset on anything added here.

Approval **adds** the granted amount (defaulting to the ask) to the account's
allowance in the same transaction that records the decision, and the row stores
that increment. A grant is an increase: replacing the number would shrink an
account that had already spent what it had — a user with 10 000 spent who is
granted 1 000 must end up with 11 000 available, not 1 000. So
`users.quota_tokens` reads as the sum of everything granted, and the increment is
applied in SQL so two approvals cannot lose one of the additions.

An account whose allowance is `NULL` (unlimited) has no number to add to:
approving a request from it records the decision and leaves the account
unlimited, because a grant must never quietly impose a cap. To set an absolute
allowance — including on an unlimited account — use
`PUT /api/v1/admin/users/{id}/quota`, which stays a separate operation.

Deleting an account keeps its `quota_requests` rows. They are the record of what
was asked and what an operator granted, which is what a later audit asks about,
so each row carries a snapshot of the applicant's and the decider's address and
stays readable after the account is gone. An open request is closed
(`cancelled`) rather than left pending, because nobody can decide it once the
applicant no longer exists. Threads, runs and files are retained for the same
reason: they are the record of what the account did, and destroying them is a
separate, explicit decision.

## UI

The operator console is its own surface at `/admin`, reached from the sidebar
entry above "Settings", which only an administrator sees. It sits outside the
workspace shell: the platform sidebar is replaced by the console rail, which
lists "Users" (`/admin/users`), "Quota requests" (`/admin/requests`) and "Models"
(`/admin/models`), and ends with the way back to the platform. Each section
renders on the right of that rail. `/admin` itself forwards to `/admin/users`,
and `/workspace/admin` forwards there too so old bookmarks keep working; a
signed-in non-admin who opens any of these paths is sent to `/workspace`. The
users page holds the account table, account suspend/restore, inline allowance
editing, password reset and deletion; the requests page holds the pending inbox
and the full history; the models page is the shared model catalog that used to
sit in the settings dialog, because what every account can pick is deployment
configuration rather than a personal preference. The allowance card at the top
of `/workspace/usage` is the user's side: what is left, when it resets, and the
request form.
