import { throwGatewayApiError } from "@/core/api/errors";
import { fetch } from "@/core/api/fetcher";
import { getBackendBaseURL } from "@/core/config";

import type {
  ManagedModel,
  ManagedModelProvider,
  ModelTestResult,
  SaveModelRequest,
} from "./management";

/**
 * The account's own catalog. It mirrors the shared management API so the model
 * editor is one component, but it is scoped by session: the Gateway derives the
 * owner from the request and never accepts one from the body.
 */
async function request<T>(
  suffix: string,
  method: string,
  body?: SaveModelRequest,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(
    `${getBackendBaseURL()}/api/personal-models${suffix}`,
    {
      method,
      signal,
      ...(body
        ? {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }
        : {}),
    },
  );
  if (!response.ok)
    await throwGatewayApiError(response, "Personal model request failed");
  return response.json() as Promise<T>;
}

export const loadPersonalModels = (signal?: AbortSignal) =>
  request<{ models: ManagedModel[] }>("", "GET", undefined, signal);

export const loadPersonalModelProviders = (signal?: AbortSignal) =>
  request<{ providers: ManagedModelProvider[] }>(
    "/providers",
    "GET",
    undefined,
    signal,
  );

export const savePersonalModel = (body: SaveModelRequest) =>
  request<ManagedModel>("", "PUT", body);

export const testPersonalModel = (
  body: SaveModelRequest,
  signal?: AbortSignal,
) => request<ModelTestResult>("/test", "POST", body, signal);

export const deletePersonalModel = (name: string) =>
  request<{ deleted: string }>(
    `/${encodeURIComponent(name)}`,
    "DELETE",
    undefined,
  );
