"use client";

import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { QuotaRequestStatus } from "@/components/workspace/quota-request-status";
import { useI18n } from "@/core/i18n/hooks";
import {
  createAdminUser,
  decideQuotaRequest,
  deleteAdminUser,
  loadAdminQuotas,
  loadQuotaRequests,
  resetUserPassword,
  setUserQuota,
  type AdminQuotaRow,
  type QuotaPeriod,
  type QuotaRequest,
} from "@/core/quota/api";

type Tab = "users" | "requests";

function formatTokens(value: number | null): string {
  if (value === null) return "∞";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

/**
 * Operator console for accounts and token allowances.
 *
 * Every mutation re-reads the whole table instead of patching the row in place:
 * approval changes both the request and the account, and a local patch would let
 * the two views disagree until the next reload.
 */
export function AdminConsole() {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("users");
  const [rows, setRows] = useState<AdminQuotaRow[]>([]);
  const [requests, setRequests] = useState<QuotaRequest[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    setError("");
    try {
      // One read of the whole history and filter in the browser: the tab badge
      // counts pending asks while the panel may be showing decided ones, and
      // two server round trips would let those two numbers disagree.
      const [users, all] = await Promise.all([
        loadAdminQuotas(),
        loadQuotaRequests("all"),
      ]);
      setRows(users);
      setRequests(all);
    } catch {
      setError(t.admin.loadFailed);
    }
  }, [t.admin.loadFailed]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await action();
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.admin.loadFailed);
    } finally {
      setBusy(false);
    }
  };

  const pendingCount = requests.filter(
    (item) => item.status === "pending",
  ).length;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 p-4 md:p-6">
      <header className="space-y-1">
        <h1 className="font-serif text-2xl">{t.admin.title}</h1>
        <p className="text-muted-foreground text-sm">{t.admin.description}</p>
      </header>

      <div className="flex gap-2 border-b pb-2">
        {(["users", "requests"] as Tab[]).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={
              tab === key
                ? "border-foreground border-b-2 px-3 pb-1 text-sm font-medium"
                : "text-muted-foreground px-3 pb-1 text-sm"
            }
          >
            {key === "users" ? t.admin.usersTab : t.admin.requestsTab}
            {key === "requests" && pendingCount > 0 && (
              <span className="bg-muted ml-2 rounded-full px-1.5 text-xs">
                {pendingCount}
              </span>
            )}
          </button>
        ))}
      </div>

      {error && <p className="text-sm text-red-500">{error}</p>}

      {tab === "users" ? (
        <UsersPanel rows={rows} busy={busy} run={run} />
      ) : (
        <RequestsPanel requests={requests} busy={busy} run={run} />
      )}
    </div>
  );
}

function UsersPanel({
  rows,
  busy,
  run,
}: {
  rows: AdminQuotaRow[];
  busy: boolean;
  run: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <CreateUserForm busy={busy} run={run} />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-muted-foreground border-b text-left">
            <tr>
              <th className="py-2 pe-3 font-medium">{t.admin.email}</th>
              <th className="py-2 pe-3 font-medium">{t.admin.role}</th>
              <th className="py-2 pe-3 font-medium">{t.admin.quota}</th>
              <th className="py-2 pe-3 font-medium">{t.admin.used}</th>
              <th className="py-2 font-medium" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td
                  colSpan={5}
                  className="text-muted-foreground py-6 text-center"
                >
                  {t.admin.noUsers}
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <UserRowView key={row.id} row={row} busy={busy} run={run} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function UserRowView({
  row,
  busy,
  run,
}: {
  row: AdminQuotaRow;
  busy: boolean;
  run: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const { t } = useI18n();
  const [tokens, setTokens] = useState(
    row.quota_tokens === null ? "" : String(row.quota_tokens),
  );
  const [period, setPeriod] = useState<QuotaPeriod>(row.quota_period);

  // Follow the server after a reload (approval can change this row remotely).
  useEffect(() => {
    setTokens(row.quota_tokens === null ? "" : String(row.quota_tokens));
    setPeriod(row.quota_period);
  }, [row.quota_tokens, row.quota_period]);

  const ratio =
    row.quota_tokens === null || row.quota_tokens === 0
      ? null
      : Math.min(100, Math.round((row.used_tokens / row.quota_tokens) * 100));

  return (
    <tr className="border-b align-middle">
      <td className="py-2 pe-3">
        <div className="flex flex-col">
          <span>{row.email}</span>
          {row.disabled && (
            <span className="text-muted-foreground text-xs">
              {t.admin.disabled}
            </span>
          )}
        </div>
      </td>
      <td className="py-2 pe-3">
        <span className="bg-muted rounded px-1.5 py-0.5 text-xs">
          {row.system_role}
        </span>
      </td>
      <td className="py-2 pe-3">
        <div className="flex items-center gap-1">
          <Input
            value={tokens}
            onChange={(event) => setTokens(event.target.value)}
            placeholder={t.admin.unlimited}
            inputMode="numeric"
            className="h-8 w-28"
          />
          <select
            value={period}
            onChange={(event) => setPeriod(event.target.value as QuotaPeriod)}
            className="border-input bg-background h-8 rounded-md border px-1 text-xs"
          >
            <option value="monthly">{t.admin.monthly}</option>
            <option value="total">{t.admin.total}</option>
          </select>
        </div>
      </td>
      <td className="py-2 pe-3">
        <div className="flex flex-col gap-1">
          <span className="text-xs">
            {formatTokens(row.used_tokens)} / {formatTokens(row.quota_tokens)}
          </span>
          {ratio !== null && (
            <span className="bg-muted block h-1 w-24 overflow-hidden rounded">
              <span
                className={
                  ratio >= 100
                    ? "block h-full bg-red-500"
                    : "block h-full bg-blue-500"
                }
                style={{ width: `${ratio}%` }}
              />
            </span>
          )}
        </div>
      </td>
      <td className="py-2">
        <div className="flex justify-end gap-1">
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(() =>
                setUserQuota(
                  row.id,
                  tokens.trim() === "" ? null : Number(tokens),
                  period,
                ),
              )
            }
          >
            {t.admin.save}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              const next = window.prompt(t.admin.resetPasswordHint);
              if (next) void run(() => resetUserPassword(row.id, next));
            }}
          >
            {t.admin.resetPassword}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  t.admin.deleteConfirm.replace("{email}", row.email),
                )
              )
                void run(() => deleteAdminUser(row.id));
            }}
          >
            {t.admin.delete}
          </Button>
        </div>
      </td>
    </tr>
  );
}

function CreateUserForm({
  busy,
  run,
}: {
  busy: boolean;
  run: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("user");
  const [tokens, setTokens] = useState("");

  if (!open) {
    return (
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        {t.admin.createUser}
      </Button>
    );
  }

  return (
    <div className="bg-muted/40 space-y-2 rounded-lg p-3">
      <p className="text-muted-foreground text-xs">{t.admin.createUserHint}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder={t.admin.email}
          className="h-8 w-56"
        />
        <Input
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder={t.admin.password}
          type="password"
          className="h-8 w-40"
        />
        <select
          value={role}
          onChange={(event) => setRole(event.target.value)}
          className="border-input bg-background h-8 rounded-md border px-2 text-xs"
        >
          <option value="user">user</option>
          <option value="admin">admin</option>
        </select>
        <Input
          value={tokens}
          onChange={(event) => setTokens(event.target.value)}
          placeholder={t.admin.quota}
          inputMode="numeric"
          className="h-8 w-28"
        />
        <Button
          size="sm"
          disabled={busy || !email || password.length < 8}
          onClick={() =>
            void run(async () => {
              await createAdminUser({
                email,
                password,
                system_role: role,
                quota_tokens: tokens.trim() === "" ? null : Number(tokens),
                quota_period: "monthly",
              });
              setEmail("");
              setPassword("");
              setTokens("");
              setOpen(false);
            })
          }
        >
          {t.admin.create}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          {t.admin.cancel}
        </Button>
      </div>
    </div>
  );
}

type RequestFilter = "pending" | "approved" | "rejected" | "superseded" | "all";

function RequestsPanel({
  requests,
  busy,
  run,
}: {
  requests: QuotaRequest[];
  busy: boolean;
  run: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const { t } = useI18n();
  const [filter, setFilter] = useState<RequestFilter>("pending");

  const filters: RequestFilter[] = [
    "pending",
    "approved",
    "rejected",
    "superseded",
    "all",
  ];
  const labels: Record<RequestFilter, string> = {
    pending: t.quota.statusPending,
    approved: t.quota.statusApproved,
    rejected: t.quota.statusRejected,
    superseded: t.quota.statusSuperseded,
    all: t.admin.statusAll,
  };
  const shown =
    filter === "all"
      ? requests
      : requests.filter((item) => item.status === filter);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1">
        {filters.map((key) => {
          const count =
            key === "all"
              ? requests.length
              : requests.filter((item) => item.status === key).length;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={
                filter === key
                  ? "bg-secondary text-secondary-foreground rounded px-2 py-1 text-xs font-medium"
                  : "text-muted-foreground hover:bg-muted rounded px-2 py-1 text-xs"
              }
            >
              {labels[key]}
              <span className="text-muted-foreground ml-1 tabular-nums">
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {shown.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t.admin.noRequests}</p>
      ) : (
        <ul className="space-y-2">
          {shown.map((request) => (
            <li key={request.id} className="rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <QuotaRequestStatus status={request.status} />
                    <span className="truncate font-medium">
                      {request.user_email ?? request.user_id}
                    </span>
                  </div>
                  <p>
                    <span className="text-muted-foreground">
                      {t.admin.requestedTokens}:{" "}
                    </span>
                    {formatTokens(request.requested_tokens)}
                    {request.granted_tokens !== null && (
                      <span className="text-muted-foreground">
                        {" · "}
                        {t.quota.granted}:{" "}
                        {formatTokens(request.granted_tokens)}
                      </span>
                    )}
                  </p>
                  {request.reason && (
                    <p className="text-muted-foreground text-xs">
                      {request.reason}
                    </p>
                  )}
                  <p className="text-muted-foreground text-xs">
                    {new Date(request.created_at).toLocaleString()}
                    {request.decided_at && (
                      <>
                        {" · "}
                        {t.admin.decidedBy}{" "}
                        {request.decided_by_email ?? request.decided_by ?? "—"}
                        {" · "}
                        {new Date(request.decided_at).toLocaleString()}
                      </>
                    )}
                  </p>
                </div>
                {request.status === "pending" && (
                  <div className="flex gap-1">
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        void run(() =>
                          decideQuotaRequest(
                            request.id,
                            true,
                            request.requested_tokens,
                          ),
                        )
                      }
                    >
                      {t.admin.approve}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() =>
                        void run(() => decideQuotaRequest(request.id, false))
                      }
                    >
                      {t.admin.reject}
                    </Button>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
