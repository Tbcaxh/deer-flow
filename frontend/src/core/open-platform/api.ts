import { z } from "zod";

import { throwGatewayApiError } from "@/core/api/errors";
import { fetch } from "@/core/api/fetcher";
import { getBackendBaseURL } from "@/core/config";

/**
 * The signed-in account's own open platform credentials.
 *
 * The list carries a four-character hint so the settings page can show which
 * token is saved; the secret itself is fetched only by
 * {@link revealOpenPlatformToken} when the owner asks to see it. Payloads are
 * parsed rather than trusted so a malformed row fails the load instead of
 * rendering a token the server did not mask.
 */

export const openPlatformCredentialSchema = z.object({
  platform_key: z.string(),
  display_name: z.string(),
  base_url: z.string().nullable(),
  token_hint: z.string(),
  created_at: z.number(),
  updated_at: z.number(),
});
export type OpenPlatformCredential = z.infer<
  typeof openPlatformCredentialSchema
>;

export type OpenPlatformCredentialInput = {
  platform_key: string;
  display_name: string;
  base_url?: string | null;
  token: string;
};

export type OpenPlatformCredentialUpdate = {
  /** A new key to rename the platform to; omit to keep the current one. */
  platform_key?: string;
  display_name?: string;
  base_url?: string | null;
  /** Omit or leave blank to keep the stored token. */
  token?: string;
};

export const openPlatformTokenSchema = z.object({
  platform_key: z.string(),
  token: z.string(),
});
export type OpenPlatformToken = z.infer<typeof openPlatformTokenSchema>;

const credentialsSchema = z
  .object({ credentials: z.array(openPlatformCredentialSchema) })
  .transform((data) => data.credentials);

async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(`${getBackendBaseURL()}${path}`, init);
  if (!response.ok)
    await throwGatewayApiError(response, "Open platform request failed");
  if (response.status === 204) return schema.parse(undefined);
  return schema.parse(await response.json());
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const loadOpenPlatformCredentials = (
  signal?: AbortSignal,
): Promise<OpenPlatformCredential[]> =>
  request("/api/v1/open-platform", credentialsSchema, { signal });

export const createOpenPlatformCredential = (
  input: OpenPlatformCredentialInput,
): Promise<OpenPlatformCredential> =>
  request(
    "/api/v1/open-platform",
    openPlatformCredentialSchema,
    jsonInit("POST", input),
  );

export const updateOpenPlatformCredential = (
  platformKey: string,
  input: OpenPlatformCredentialUpdate,
): Promise<OpenPlatformCredential> =>
  request(
    `/api/v1/open-platform/${encodeURIComponent(platformKey)}`,
    openPlatformCredentialSchema,
    jsonInit("PATCH", input),
  );

export const deleteOpenPlatformCredential = (
  platformKey: string,
): Promise<unknown> =>
  request(
    `/api/v1/open-platform/${encodeURIComponent(platformKey)}`,
    z.unknown(),
    { method: "DELETE" },
  );

/**
 * The stored token in clear, for the owner's explicit "show token" action.
 *
 * Deliberately separate from the listing: a page that only renders the platform
 * list never receives the secret.
 */
export const revealOpenPlatformToken = (
  platformKey: string,
): Promise<OpenPlatformToken> =>
  request(
    `/api/v1/open-platform/${encodeURIComponent(platformKey)}/token`,
    openPlatformTokenSchema,
  );
