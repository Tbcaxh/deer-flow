"use client";

import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { updateUserAccount } from "@/core/auth/admin-users";
import { useI18n } from "@/core/i18n/hooks";
import {
  createAdminUser,
  deleteAdminUser,
  loadAdminQuotas,
  resetUserPassword,
  setUserQuota,
  type AdminQuotaRow,
  type QuotaPeriod,
} from "@/core/quota/api";

import { formatTokens } from "./format-tokens";
import { useAdminAction } from "./use-admin-action";

type Run = ReturnType<typeof useAdminAction>["run"];

/**
 * The console's account table: create, suspend, allowance, password and
 * deletion, all against `/api/v1/admin/*`.
 */
export function AdminUsersPage() {
  const { t } = useI18n();
  const [rows, setRows] = useState<AdminQuotaRow[]>([]);
  const [loadError, setLoadError] = useState("");

  const reload = useCallback(async () => {
    try {
      setRows(await loadAdminQuotas());
      setLoadError("");
    } catch {
      setLoadError(t.admin.loadFailed);
    }
  }, [t.admin.loadFailed]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const { busy, error, run } = useAdminAction(reload, t.admin.loadFailed);
  const message = error || loadError;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 p-4 md:p-6">
      <header className="space-y-1">
        <h2 className="font-serif text-2xl">{t.admin.navUsers}</h2>
        <p className="text-muted-foreground text-sm">
          {t.admin.usersDescription}
        </p>
      </header>

      {message && <p className="text-sm text-red-500">{message}</p>}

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
  run: Run;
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
            onClick={() =>
              void run(() =>
                updateUserAccount(row.id, { disabled: !row.disabled }),
              )
            }
          >
            {row.disabled ? t.admin.enable : t.admin.disable}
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

function CreateUserForm({ busy, run }: { busy: boolean; run: Run }) {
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
