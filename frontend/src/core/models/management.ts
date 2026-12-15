import { throwGatewayApiError } from "@/core/api/errors";
import { fetch } from "@/core/api/fetcher";
import { getBackendBaseURL } from "@/core/config";

export type ModelDraft = {
  name: string;
  display_name: string;
  provider: string;
  model: string;
  base_url?: string | null;
  api_key?: string;
  enabled: boolean;
  supports_vision: boolean | null;
  reasoning?: Record<string, unknown> | null;
  context_window: number | null;
  max_tokens: number | null;
};
export type ManagedModel = Omit<ModelDraft, "api_key"> & {
  revision: string;
  /** `personal` records live in the current account's own catalog. */
  source: "managed" | "personal";
  has_api_key: boolean;
  conflict?: boolean;
};
export type ManagedModelProvider = {
  id: string;
  display_name: string;
  requires_api_key: boolean;
  custom_endpoint: boolean;
};

/**
 * Every OpenAI-compatible client appends `/chat/completions` itself, so a base
 * URL copied from a provider console (which shows the whole endpoint) would
 * request that path twice and fail with a 404 on the doubled path. Trim it the
 * same way the Gateway does, so the field shows what will actually be used.
 */
export function normalizeBaseURL(value: string): string {
  return value
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/(?:chat\/)?completions$/i, "")
    .replace(/\/+$/, "");
}
export const loadManagedModelProviders = (signal?: AbortSignal) =>
  request<{ providers: ManagedModelProvider[] }>(
    "/providers",
    "GET",
    undefined,
    signal,
  );

export type ConfigModel = {
  name: string;
  display_name: string;
  model: string;
  source: "config";
  /** The console edits these too; the edit is stored apart from config.yaml. */
  editable: true;
  /** True once an edit is stored; `revision` is that record's save token. */
  overridden: boolean;
  revision: string | null;
  enabled: boolean;
  /** Fixed by the file: a config model names its own adapter and endpoints. */
  provider: "config";
  base_url: string | null;
  has_api_key: boolean;
  context_window: number | null;
  max_tokens: number | null;
  supports_vision: boolean;
};
/**
 * What the console may change about a `config.yaml` model. Everything else the
 * file declares — adapter, extra body, reasoning contract — is kept, which is
 * why this is a patch and not a model record. `null` means "leave the file's
 * value"; an absent `api_key` keeps the stored one, `""` drops it.
 */
export type ConfigModelPatch = {
  name: string;
  enabled?: boolean | null;
  display_name?: string | null;
  model?: string | null;
  base_url?: string | null;
  api_key?: string;
  context_window?: number | null;
  max_tokens?: number | null;
  supports_vision?: boolean | null;
};
export type ConfigModelDraft = {
  name: string;
  enabled: boolean;
  display_name: string;
  model: string;
  base_url: string;
  /** Blank keeps whatever key is stored: the dialog never renders a saved one. */
  api_key?: string;
  context_window: number | null;
  max_tokens: number | null;
  supports_vision: boolean | null;
};
export type SaveModelRequest = {
  config: ModelDraft;
  expected_revision: string | null;
};
export type SaveConfigModelRequest = {
  config: ConfigModelPatch;
  expected_revision: string | null;
};
export function configModelDraft(model: ConfigModel): ConfigModelDraft {
  return {
    name: model.name,
    enabled: model.enabled,
    display_name: model.display_name,
    model: model.model,
    base_url: model.base_url ?? "",
    context_window: model.context_window,
    max_tokens: model.max_tokens,
    supports_vision: model.supports_vision,
  };
}
/** The patch for a draft: empty text fields become "leave the file's value". */
export function configModelPatch(draft: ConfigModelDraft): ConfigModelPatch {
  return {
    name: draft.name,
    enabled: draft.enabled,
    display_name: draft.display_name.trim() || null,
    model: draft.model.trim() || null,
    base_url: draft.base_url.trim() ? normalizeBaseURL(draft.base_url) : null,
    context_window: draft.context_window,
    max_tokens: draft.max_tokens,
    supports_vision: draft.supports_vision,
  };
}

async function request<T>(
  suffix: string,
  method: string,
  body?:
    | SaveModelRequest
    | SaveConfigModelRequest
    | ModelConnection
    | { connection: ModelConnection; model: string },
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(
    `${getBackendBaseURL()}/api/managed-models${suffix}`,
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
    await throwGatewayApiError(response, "Model management request failed");
  return response.json() as Promise<T>;
}

export const loadManagedModels = (signal?: AbortSignal) =>
  request<{ models: (ManagedModel | ConfigModel)[] }>(
    "",
    "GET",
    undefined,
    signal,
  );
export const saveManagedModel = (body: SaveModelRequest) =>
  request<ManagedModel>("", "PUT", body);

/** Edit or disable a model declared in `config.yaml`; the file is not rewritten. */
export const saveConfigModel = (name: string, body: SaveConfigModelRequest) =>
  request<ConfigModel>(`/config/${encodeURIComponent(name)}`, "PUT", body);
/** Drop every console edit of one `config.yaml` model. */
export const resetConfigModel = (name: string) =>
  request<ConfigModel>(`/config/${encodeURIComponent(name)}`, "DELETE");
export type ModelTestResult = {
  ok: boolean;
  message:
    | "success"
    | "tool_call_missing"
    | "connection_failed"
    | "authentication_failed"
    | "missing_api_key"
    | "response_limit";
};
export const testManagedModel = (
  body: SaveModelRequest,
  signal?: AbortSignal,
) => request<ModelTestResult>("/test", "POST", body, signal);
/** Probe a config.yaml model with the draft's edits, without saving them. */
export const testConfigModel = (
  name: string,
  body: SaveConfigModelRequest,
  signal?: AbortSignal,
) =>
  request<ModelTestResult>(
    `/config/${encodeURIComponent(name)}/test`,
    "POST",
    body,
    signal,
  );

export function modelDraft(
  model?: ManagedModel,
  fallbackProvider = "openai",
): ModelDraft {
  return {
    name: model?.name ?? "",
    display_name: model?.display_name ?? "",
    provider: model?.provider ?? fallbackProvider,
    model: model?.model ?? "",
    ...(model?.provider === "openai-compatible"
      ? { base_url: model.base_url ?? "" }
      : {}),
    enabled: model?.enabled ?? true,
    supports_vision: model?.supports_vision ?? null,
    ...(model?.reasoning ? { reasoning: model.reasoning } : {}),
    context_window: model?.context_window ?? null,
    max_tokens: model?.max_tokens ?? null,
  };
}

export type ModelConnection = {
  provider: string;
  base_url?: string;
  api_key?: string;
  saved_model_name?: string;
  expected_revision?: string;
};
export type CatalogModel = { id: string; configured: boolean };
export const discoverModels = (body: ModelConnection, signal?: AbortSignal) =>
  request<{ models: CatalogModel[]; truncated: boolean }>(
    "/discover",
    "POST",
    body,
    signal,
  );
export type ImportResult =
  | { status: "saved" | "existing"; model: ManagedModel }
  | {
      status: "failed";
      message: Awaited<ReturnType<typeof testManagedModel>>["message"];
    };
export const importCatalogModel = (
  connection: ModelConnection,
  model: string,
  signal?: AbortSignal,
) => request<ImportResult>("/import", "POST", { connection, model }, signal);
