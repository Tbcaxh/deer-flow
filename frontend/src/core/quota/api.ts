import { z } from "zod";

import { throwGatewayApiError } from "@/core/api/errors";
import { fetch } from "@/core/api/fetcher";
import { getBackendBaseURL } from "@/core/config";

/**
 * Token-quota client (account view + operator console).
 *
 * Payloads are parsed, not trusted: the console renders numbers an operator
 * acts on, so a malformed body must fail the load instead of painting a bogus
 * allowance the operator then "confirms".
 */

export const quotaPeriodSchema = z.enum(["monthly", "total"]);
export type QuotaPeriod = z.infer<typeof quotaPeriodSchema>;

export const quotaStatusSchema = z.object({
  user_id: z.string(),
  quota_tokens: z.number().nullable(),
  quota_period: quotaPeriodSchema,
  used_tokens: z.number(),
  remaining_tokens: z.number().nullable(),
  window_start: z.string().nullable(),
  resets_at: z.string().nullable(),
});
export type QuotaStatus = z.infer<typeof quotaStatusSchema>;

export const adminQuotaRowSchema = quotaStatusSchema.extend({
  id: z.string(),
  email: z.string(),
  system_role: z.string(),
  disabled: z.boolean(),
});
export type AdminQuotaRow = z.infer<typeof adminQuotaRowSchema>;

export const quotaRequestStatusSchema = z.enum([
  "pending",
  "approved",
  "rejected",
  "superseded",
  "cancelled",
]);
export type QuotaRequestStatus = z.infer<typeof quotaRequestStatusSchema>;

export const quotaRequestSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  // Null once the account is deleted; the row keeps its `user_id`.
  user_email: z.string().nullable().optional(),
  // True when the account no longer exists: the console labels the snapshot
  // address instead of pretending the account is still there.
  user_deleted: z.boolean().default(false),
  requested_tokens: z.number(),
  reason: z.string().nullable(),
  // Kept as a plain string: the console must still render a status a newer
  // gateway introduced, rather than failing the whole load on it.
  status: z.string(),
  granted_tokens: z.number().nullable(),
  decided_by: z.string().nullable(),
  decided_by_email: z.string().nullable().optional(),
  decided_at: z.string().nullable(),
  created_at: z.string(),
});
export type QuotaRequest = z.infer<typeof quotaRequestSchema>;

async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(`${getBackendBaseURL()}${path}`, init);
  if (!response.ok)
    await throwGatewayApiError(response, "Quota request failed");
  if (response.status === 204) return schema.parse(undefined);
  return schema.parse(await response.json());
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const loadMyQuota = (signal?: AbortSignal): Promise<QuotaStatus> =>
  request("/api/v1/quota/me", quotaStatusSchema, { signal });

export const requestMoreQuota = (
  requestedTokens: number,
  reason?: string,
): Promise<QuotaRequest> =>
  request(
    "/api/v1/quota/requests",
    quotaRequestSchema,
    jsonInit("POST", { requested_tokens: requestedTokens, reason }),
  );

export const loadMyQuotaRequests = (): Promise<QuotaRequest[]> =>
  request(
    "/api/v1/quota/requests",
    z
      .object({ requests: z.array(quotaRequestSchema) })
      .transform((d) => d.requests),
  );

export const loadAdminQuotas = (
  signal?: AbortSignal,
): Promise<AdminQuotaRow[]> =>
  request(
    "/api/v1/admin/quotas",
    z
      .object({ users: z.array(adminQuotaRowSchema) })
      .transform((data) => data.users),
    { signal },
  );

export const setUserQuota = (
  userId: string,
  quotaTokens: number | null,
  quotaPeriod: QuotaPeriod,
): Promise<unknown> =>
  request(
    `/api/v1/admin/users/${encodeURIComponent(userId)}/quota`,
    z.unknown(),
    jsonInit("PUT", { quota_tokens: quotaTokens, quota_period: quotaPeriod }),
  );

export const createAdminUser = (input: {
  email: string;
  password: string;
  system_role: string;
  quota_tokens: number | null;
  quota_period: QuotaPeriod;
}): Promise<unknown> =>
  request("/api/v1/admin/users", z.unknown(), jsonInit("POST", input));

export const resetUserPassword = (
  userId: string,
  newPassword: string,
): Promise<unknown> =>
  request(
    `/api/v1/admin/users/${encodeURIComponent(userId)}/reset-password`,
    z.unknown(),
    jsonInit("POST", { new_password: newPassword }),
  );

export const deleteAdminUser = (userId: string): Promise<unknown> =>
  request(`/api/v1/admin/users/${encodeURIComponent(userId)}`, z.unknown(), {
    method: "DELETE",
  });

export const loadQuotaRequests = (
  status:
    | "pending"
    | "approved"
    | "rejected"
    | "superseded"
    | "all" = "pending",
): Promise<QuotaRequest[]> =>
  request(
    // The console filters client-side across statuses, so it asks for one wide
    // page (the server caps the limit at 500) instead of re-querying per tab.
    `/api/v1/admin/quota-requests?status=${status}&limit=500`,
    z
      .object({ requests: z.array(quotaRequestSchema) })
      .transform((data) => data.requests),
  );

export const decideQuotaRequest = (
  requestId: string,
  approve: boolean,
  grantedTokens?: number | null,
): Promise<QuotaRequest> =>
  request(
    `/api/v1/admin/quota-requests/${encodeURIComponent(requestId)}/decide`,
    quotaRequestSchema,
    jsonInit("POST", {
      approve,
      granted_tokens: grantedTokens ?? null,
    }),
  );
