"use client";

import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { QuotaRequestStatus } from "@/components/workspace/quota-request-status";
import { useI18n } from "@/core/i18n/hooks";
import {
  loadMyQuota,
  loadMyQuotaRequests,
  requestMoreQuota,
  type QuotaRequest,
  type QuotaStatus,
} from "@/core/quota/api";
import { formatDate } from "@/core/utils/datetime";

/**
 * The account's own allowance, with the ask-for-more path.
 *
 * A run blocked by the Gateway returns 429 `quota_exceeded`; this card is where
 * the user finds out why and what to do about it, so it sits next to the usage
 * numbers rather than inside an error dialog.
 *
 * The request history is read from the same endpoint that answers "is one
 * still open": a submitted ask that silently disappears teaches nobody
 * anything, and a decision reached without telling the asker looks arbitrary.
 */
export function QuotaAllowanceCard() {
  const { t, locale } = useI18n();
  const text = t.quota;
  const [status, setStatus] = useState<QuotaStatus | null>(null);
  const [history, setHistory] = useState<QuotaRequest[]>([]);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [quota, requests] = await Promise.all([
        loadMyQuota(),
        loadMyQuotaRequests(),
      ]);
      setStatus(quota);
      setHistory(requests);
    } catch {
      // The card is informational: a failure here must not break the page.
      setStatus(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (status === null) return null;

  const unlimited = status.quota_tokens === null;
  const exhausted =
    status.quota_tokens !== null && status.used_tokens >= status.quota_tokens;
  const pending = history.some((item) => item.status === "pending");

  const submit = async () => {
    const tokens = Number(amount);
    if (!Number.isFinite(tokens) || tokens <= 0) return;
    setBusy(true);
    setError("");
    try {
      await requestMoreQuota(tokens, reason.trim() || undefined);
      setMessage(text.submitted);
      setOpen(false);
      setAmount("");
      setReason("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : text.submitted);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
        <h2 className="text-sm font-medium">{text.title}</h2>
        {/* An unlimited account has no cap to raise, so asking for more has
            nothing to grant. Offering the form would end in a decision that
            changes nothing. */}
        {!unlimited && (
          <Button size="sm" variant="outline" onClick={() => setOpen(!open)}>
            {text.requestMore}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
          <p>
            <span className="text-muted-foreground">{text.total}: </span>
            {unlimited
              ? text.unlimited
              : (status.quota_tokens ?? 0).toLocaleString(locale)}
          </p>
          <p>
            <span className="text-muted-foreground">{text.used}: </span>
            {status.used_tokens.toLocaleString(locale)}
          </p>
          <p>
            <span className="text-muted-foreground">{text.remaining}: </span>
            {unlimited
              ? text.unlimited
              : (status.remaining_tokens ?? 0).toLocaleString(locale)}
          </p>
          {status.resets_at && (
            <p className="text-muted-foreground">
              {text.resetsOn.replace(
                "{date}",
                formatDate(status.resets_at, locale),
              )}
            </p>
          )}
        </div>

        {exhausted && <p className="text-sm text-red-500">{text.exhausted}</p>}
        {pending && (
          <p className="text-muted-foreground text-sm">{text.pending}</p>
        )}
        {message && <p className="text-sm text-emerald-600">{message}</p>}
        {error && <p className="text-sm text-red-500">{error}</p>}

        {open && (
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            <Input
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder={text.amount}
              inputMode="numeric"
              className="h-8 w-40"
            />
            <Input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={text.reason}
              className="h-8 flex-1"
            />
            <Button
              size="sm"
              disabled={busy || !amount}
              onClick={() => void submit()}
            >
              {text.submit}
            </Button>
          </div>
        )}

        {history.length > 0 && (
          <div className="space-y-2 border-t pt-3">
            <p className="text-muted-foreground text-xs">{text.history}</p>
            <ul className="space-y-2">
              {history.slice(0, 8).map((item) => (
                <li key={item.id} className="space-y-0.5 text-xs">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <QuotaRequestStatus status={item.status} />
                    <span className="font-medium tabular-nums">
                      {item.requested_tokens.toLocaleString(locale)}
                    </span>
                    {item.reason && (
                      <span className="text-muted-foreground truncate">
                        {item.reason}
                      </span>
                    )}
                    <span className="text-muted-foreground ml-auto tabular-nums">
                      {formatDate(item.created_at, locale)}
                    </span>
                  </div>
                  {item.decided_at && (
                    <p className="text-muted-foreground">
                      {item.granted_tokens !== null &&
                        `${text.granted} ${item.granted_tokens.toLocaleString(locale)} · `}
                      {text.decidedOn.replace(
                        "{date}",
                        formatDate(item.decided_at, locale),
                      )}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
