"use client";

import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { QuotaRequestStatus } from "@/components/workspace/quota-request-status";
import { useI18n } from "@/core/i18n/hooks";
import {
  decideQuotaRequest,
  loadQuotaRequests,
  type QuotaRequest,
} from "@/core/quota/api";
import { formatDateTime } from "@/core/utils/datetime";

import { formatTokens } from "./format-tokens";
import { useAdminAction } from "./use-admin-action";

type RequestFilter =
  | "pending"
  | "approved"
  | "rejected"
  | "superseded"
  | "cancelled"
  | "all";

/**
 * The console's quota inbox: one read of the whole history, filtered in the
 * browser so the chip counts and the list always describe the same rows.
 */
export function AdminRequestsPage() {
  const { t, locale } = useI18n();
  const [requests, setRequests] = useState<QuotaRequest[]>([]);
  const [filter, setFilter] = useState<RequestFilter>("pending");
  const [loadError, setLoadError] = useState("");

  const reload = useCallback(async () => {
    try {
      setRequests(await loadQuotaRequests("all"));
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

  const filters: RequestFilter[] = [
    "pending",
    "approved",
    "rejected",
    "superseded",
    "cancelled",
    "all",
  ];
  const labels: Record<RequestFilter, string> = {
    pending: t.quota.statusPending,
    approved: t.quota.statusApproved,
    rejected: t.quota.statusRejected,
    superseded: t.quota.statusSuperseded,
    cancelled: t.quota.statusCancelled,
    all: t.admin.statusAll,
  };
  const shown =
    filter === "all"
      ? requests
      : requests.filter((item) => item.status === filter);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 p-4 md:p-6">
      <header className="space-y-1">
        <h2 className="font-serif text-2xl">{t.admin.navRequests}</h2>
        <p className="text-muted-foreground text-sm">
          {t.admin.requestsDescription}
        </p>
      </header>

      {message && <p className="text-sm text-red-500">{message}</p>}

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
                      {request.user_email ?? "—"}
                    </span>
                    {request.user_deleted && (
                      <span className="text-muted-foreground text-xs">
                        {t.admin.deletedAccount}
                      </span>
                    )}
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
                    {formatDateTime(request.created_at, locale)}
                    {request.decided_at && (
                      <>
                        {" · "}
                        {t.admin.decidedBy} {request.decided_by_email ?? "—"}
                        {" · "}
                        {formatDateTime(request.decided_at, locale)}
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
