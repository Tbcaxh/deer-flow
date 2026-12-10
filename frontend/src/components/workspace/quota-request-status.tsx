"use client";

import { Badge } from "@/components/ui/badge";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

const TONE: Record<string, string> = {
  pending: "border-amber-500/40 text-amber-600",
  approved: "border-emerald-500/40 text-emerald-600",
  rejected: "border-red-500/40 text-red-600",
  superseded: "text-muted-foreground",
  cancelled: "text-muted-foreground",
};

/**
 * One quota request's state, labelled in the reader's language.
 *
 * The status is a plain string from the API, so an unknown value renders as
 * itself instead of blanking the row — a gateway newer than this bundle must
 * still produce a readable history.
 */
export function QuotaRequestStatus({ status }: { status: string }) {
  const { t } = useI18n();
  const labels: Record<string, string> = {
    pending: t.quota.statusPending,
    approved: t.quota.statusApproved,
    rejected: t.quota.statusRejected,
    superseded: t.quota.statusSuperseded,
    cancelled: t.quota.statusCancelled,
  };

  return (
    <Badge variant="outline" className={cn("shrink-0", TONE[status])}>
      {labels[status] ?? status}
    </Badge>
  );
}
