"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAuth } from "@/core/auth/AuthProvider";
import { useI18n } from "@/core/i18n/hooks";
import { MODELS_QUERY_KEY } from "@/core/models/hooks";
import {
  loadManagedModels,
  loadManagedModelProviders,
  modelDraft,
  normalizeBaseURL,
  saveConfigModel,
  saveManagedModel,
  testManagedModel,
  type ConfigModel,
  type ManagedModel,
  type ManagedModelProvider,
  type ModelConnection,
  type ModelTestResult,
  type SaveModelRequest,
} from "@/core/models/management";
import {
  deletePersonalModel,
  loadPersonalModels,
  loadPersonalModelProviders,
  savePersonalModel,
  testPersonalModel,
} from "@/core/models/personal-models";
import { isStaticWebsiteOnly } from "@/core/static-mode";

import { ConfigModelEditor } from "./config-model-editor";
import { ModelCatalogDialog } from "./model-catalog-dialog";
import { ModelConnectionFields } from "./model-connection-fields";
import { modelManagementError } from "./model-management-error";
import { SettingsSection } from "./settings-section";

/**
 * Shared models are deployment-wide (`/admin/models`); personal models are the
 * signed-in account's own catalog (Settings → Models). Both render through this
 * page, because the editor, validation and probe are identical — only the
 * storage scope and who may write differ.
 */
export type ModelSettingsScope = "shared" | "personal";

/** One row of either catalog: a shared config entry, a shared model, or a personal model. */
type CatalogEntry = ManagedModel | ConfigModel;

type SaveModel = (body: SaveModelRequest) => Promise<ManagedModel>;
type TestModel = (
  body: SaveModelRequest,
  signal?: AbortSignal,
) => Promise<ModelTestResult>;

export function ModelSettingsPage({
  scope = "shared",
}: {
  scope?: ModelSettingsScope;
} = {}) {
  const { user } = useAuth();
  const { t } = useI18n();
  const personal = scope === "personal";
  // Editor and list strings are shared word for word with the console; only the
  // personal catalog's framing words live in their own block.
  const text = t.settings.models;
  const page = t.settings.personalModels;
  const client = useQueryClient();
  // A shared catalog changes what every account can pick, so only an
  // administrator writes it. A personal catalog is private to whoever is signed
  // in, so any account may write its own.
  const canManage =
    !isStaticWebsiteOnly() &&
    user !== null &&
    (personal || user.system_role === "admin");
  const queryKey = personal
    ? ["personal-models", user?.id]
    : ["managed-models", user?.id];
  const catalogKey = personal ? "personal-models" : "managed-models";
  const loadCatalog: (signal?: AbortSignal) => Promise<{
    models: CatalogEntry[];
  }> = personal ? loadPersonalModels : loadManagedModels;
  const loadProviders = personal
    ? loadPersonalModelProviders
    : loadManagedModelProviders;
  const saveModel: SaveModel = personal ? savePersonalModel : saveManagedModel;
  const testModel: TestModel = personal ? testPersonalModel : testManagedModel;
  const catalog = useQuery({
    queryKey,
    queryFn: ({ signal }) => loadCatalog(signal),
    enabled: canManage,
  });
  const providers = useQuery({
    queryKey: [
      personal ? "personal-model-providers" : "managed-model-providers",
      user?.id,
    ],
    queryFn: ({ signal }) => loadProviders(signal),
    enabled: canManage,
    staleTime: Infinity,
  });
  const [editing, setEditing] = useState<CatalogEntry | "new" | null>(null);
  const [pending, setPending] = useState(false);
  const [importing, setImporting] = useState(false);
  const [search, setSearch] = useState("");
  // A config.yaml model opens its own dialog: its provider is fixed by the file,
  // and the edit is stored as a patch instead of a model record.
  const editingManaged =
    editing !== null && editing !== "new" && editing.source !== "config"
      ? editing
      : null;
  const editingConfig =
    editing !== null && editing !== "new" && editing.source === "config"
      ? editing
      : null;
  async function refresh() {
    await Promise.all([
      client.invalidateQueries({ queryKey: [catalogKey] }),
      // The picker reads `/api/models`; a saved or deleted personal model must
      // appear (or vanish) there without a reload.
      client.invalidateQueries({ queryKey: MODELS_QUERY_KEY }),
    ]);
  }
  async function toggle(model: CatalogEntry) {
    setPending(true);
    try {
      if (model.source === "config") {
        // Only `enabled` is sent: the Gateway merges it over the stored patch,
        // so a toggle never drops an earlier edit of this model.
        await saveConfigModel(model.name, {
          config: { name: model.name, enabled: !model.enabled },
          expected_revision: model.revision,
        });
      } else {
        await saveModel({
          config: { ...modelDraft(model), enabled: !model.enabled },
          expected_revision: model.revision,
        });
      }
      await refresh();
    } catch (error) {
      toast.error(modelManagementError(error, text));
    } finally {
      setPending(false);
    }
  }
  async function remove(model: ManagedModel) {
    if (!personal) return;
    if (!window.confirm(page.deleteConfirm)) return;
    setPending(true);
    try {
      await deletePersonalModel(model.name);
      await refresh();
      toast.success(page.deleted);
    } catch (error) {
      toast.error(modelManagementError(error, text));
    } finally {
      setPending(false);
    }
  }
  return (
    <SettingsSection
      title={personal ? page.title : text.title}
      description={personal ? page.description : text.description}
    >
      {!canManage ? (
        <p>{personal ? page.signInRequired : text.adminOnly}</p>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {!personal && (
              <Button
                disabled={pending || !providers.data}
                onClick={() => setImporting(true)}
              >
                {text.importTitle}
              </Button>
            )}
            <Button
              disabled={pending || !providers.data}
              onClick={() => setEditing("new")}
            >
              {personal ? page.add : text.add}
            </Button>
            <Button
              variant="outline"
              disabled={pending || catalog.isFetching}
              onClick={() => {
                void catalog.refetch();
                void providers.refetch();
              }}
            >
              {text.reload}
            </Button>
          </div>
          {(catalog.isLoading || providers.isLoading) && (
            <p role="status">{text.loading}</p>
          )}
          {(catalog.error ?? providers.error) && (
            <div role="alert">
              <p>{text.failed}</p>
            </div>
          )}
          {catalog.data?.models.length === 0 && <p>{text.empty}</p>}
          <Input
            aria-label={text.searchModels}
            placeholder={text.searchModels}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {catalog.data?.models
            .filter((model) =>
              [
                model.model,
                model.name,
                model.display_name,
                model.source === "config" ? "" : model.provider,
              ].some((value) =>
                value
                  ?.toLocaleLowerCase()
                  .includes(search.trim().toLocaleLowerCase()),
              ),
            )
            .map((model) => (
              <div
                key={`${model.source}:${model.name}`}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4"
              >
                <div>
                  <p className="font-medium">
                    {model.display_name || model.name}
                  </p>
                  <p className="text-muted-foreground text-sm">
                    {model.source !== "config" && (
                      <>
                        {model.provider === "openai-compatible"
                          ? text.customProvider
                          : (providers.data?.providers.find(
                              (p) => p.id === model.provider,
                            )?.display_name ?? model.provider)}{" "}
                        ·{" "}
                      </>
                    )}
                    {model.model} ·{" "}
                    {model.source === "config" && <>{text.yaml} · </>}
                    {model.enabled ? text.enabled : text.disabled}
                    {model.source === "config" && model.overridden
                      ? ` · ${text.overridden}`
                      : null}
                  </p>
                  {model.source !== "config" && model.conflict && (
                    <p role="alert">{text.conflict}</p>
                  )}
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    disabled={
                      pending || (model.source !== "config" && model.conflict)
                    }
                    onClick={() => setEditing(model)}
                  >
                    {text.edit}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={
                      pending || (model.source !== "config" && model.conflict)
                    }
                    onClick={() => void toggle(model)}
                  >
                    {model.enabled ? text.disable : text.enable}
                  </Button>
                  {personal && model.source !== "config" && (
                    <Button
                      variant="outline"
                      disabled={pending}
                      onClick={() => void remove(model)}
                    >
                      {page.delete}
                    </Button>
                  )}
                </div>
              </div>
            ))}
          {importing && !personal && (
            <ModelCatalogDialog
              key={user?.id}
              models={(catalog.data?.models ?? []).filter(
                (model): model is ManagedModel => model.source === "managed",
              )}
              providers={providers.data?.providers ?? []}
              close={() => setImporting(false)}
              saved={refresh}
            />
          )}
          {(editing === "new" || editingManaged !== null) && (
            <ModelEditor
              key={`${user?.id}:${personal ? "personal" : "shared"}:${
                editing === "new" ? "new" : editingManaged?.name
              }`}
              model={
                editing === "new" ? undefined : (editingManaged ?? undefined)
              }
              close={() => setEditing(null)}
              saved={refresh}
              providers={providers.data?.providers ?? []}
              save={saveModel}
              probe={testModel}
              defaultProvider={personal ? "openai-compatible" : "openai"}
            />
          )}
          {editingConfig !== null && (
            <ConfigModelEditor
              key={`config:${editingConfig.name}`}
              model={editingConfig}
              close={() => setEditing(null)}
              saved={refresh}
            />
          )}
        </div>
      )}
    </SettingsSection>
  );
}

function ModelEditor({
  model,
  close,
  saved,
  providers,
  save,
  probe,
  defaultProvider,
}: {
  model?: ManagedModel;
  close: () => void;
  saved: () => Promise<void>;
  providers: ManagedModelProvider[];
  save: SaveModel;
  probe: TestModel;
  defaultProvider: string;
}) {
  const { t } = useI18n();
  const text = t.settings.models;
  const [draft, setDraft] = useState(() => modelDraft(model, defaultProvider));
  const key = draft.api_key ?? "";
  const clearKey = draft.api_key === "";
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState("");
  const active = useRef(true);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      abort.current?.abort();
    };
  }, []);
  const provider = providers.find((item) => item.id === draft.provider);
  const sameConnection =
    model?.provider === draft.provider &&
    (draft.provider !== "openai-compatible" ||
      normalizeBaseURL(model?.base_url ?? "") ===
        normalizeBaseURL(draft.base_url ?? ""));
  const canKeepKey = sameConnection && model?.has_api_key;
  const requiresKey =
    provider?.requires_api_key ?? draft.provider !== "openai-compatible";
  const missingKey = requiresKey && ((!key.trim() && !canKeepKey) || clearKey);
  function changeConnection(next: ModelConnection) {
    const rest = { ...draft };
    delete rest.base_url;
    delete rest.api_key;
    if (next.provider !== draft.provider) {
      delete rest.reasoning;
      rest.supports_vision = null;
      rest.context_window = null;
      rest.max_tokens = null;
    }
    setDraft({
      ...rest,
      provider: next.provider,
      ...(next.base_url !== undefined ? { base_url: next.base_url } : {}),
      ...(next.api_key !== undefined ? { api_key: next.api_key } : {}),
    });
    setResult("");
    abort.current?.abort();
  }
  function body() {
    // Enter submits without blurring, so normalize here as well: a full
    // endpoint would make the client request `/chat/completions` twice.
    const { base_url: baseURL, ...rest } = draft;
    return {
      config: baseURL
        ? { ...rest, base_url: normalizeBaseURL(baseURL) }
        : draft,
      expected_revision: model?.revision ?? null,
    };
  }
  async function submit(sendProbe: boolean) {
    if (missingKey && (sendProbe || draft.enabled)) {
      setResult(text.missing_api_key);
      return;
    }
    setPending(true);
    setResult("");
    try {
      if (sendProbe) {
        abort.current = new AbortController();
        const response = await probe(body(), abort.current.signal);
        if (active.current) setResult(text[response.message]);
      } else {
        await save(body());
        await saved();
        if (active.current) {
          toast.success(text.saved);
          close();
        }
      }
    } catch (error) {
      if (active.current) setResult(modelManagementError(error, text));
    } finally {
      if (active.current) setPending(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <DialogContent className="flex h-[90vh] flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>{model ? text.edit : text.add}</DialogTitle>
          <DialogDescription>{text.formDescription}</DialogDescription>
        </DialogHeader>
        <form
          className="flex min-h-0 flex-1 flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(false);
          }}
        >
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            <fieldset disabled={pending} className="space-y-3">
              <ModelConnectionFields
                value={{
                  provider: draft.provider,
                  base_url: draft.base_url ?? undefined,
                  api_key: draft.api_key,
                }}
                providers={providers}
                canKeepKey={canKeepKey}
                allowClearKey
                requireKey={draft.enabled}
                onChange={changeConnection}
              />
              {model && !sameConnection && (
                <p role="status">{text.providerChanged}</p>
              )}
              <label className="block space-y-1">
                <span>{text.modelId}</span>
                <Input
                  required
                  maxLength={200}
                  value={draft.model}
                  onChange={(e) => {
                    setDraft({ ...draft, model: e.target.value });
                    setResult("");
                  }}
                />
              </label>
              <details>
                <summary className="cursor-pointer">{text.advanced}</summary>
                <div className="space-y-3 pt-3">
                  {model && (
                    <label className="block space-y-1">
                      <span>{text.name}</span>
                      <Input value={draft.name} disabled />
                    </label>
                  )}
                  <label className="block space-y-1">
                    <span>{text.displayName}</span>
                    <Input
                      maxLength={100}
                      value={draft.display_name}
                      onChange={(e) =>
                        setDraft({ ...draft, display_name: e.target.value })
                      }
                    />
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={draft.enabled}
                      onChange={(e) => {
                        setDraft({ ...draft, enabled: e.target.checked });
                        setResult("");
                      }}
                    />
                    {text.enabled}
                  </label>
                  <label className="block space-y-1">
                    <span>{text.contextWindow}</span>
                    <Input
                      type="number"
                      min={1}
                      step={1}
                      value={draft.context_window ?? ""}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          context_window: e.target.value
                            ? Number(e.target.value)
                            : null,
                        })
                      }
                    />
                  </label>
                  <label className="block space-y-1">
                    <span>{text.maxTokens}</span>
                    <Input
                      type="number"
                      min={1}
                      step={1}
                      value={draft.max_tokens ?? ""}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          max_tokens: e.target.value
                            ? Number(e.target.value)
                            : null,
                        })
                      }
                    />
                  </label>
                  <div className="space-y-1">
                    <label id="model-vision-label">{text.vision}</label>
                    <Select
                      value={
                        draft.supports_vision === null
                          ? "auto"
                          : String(draft.supports_vision)
                      }
                      onValueChange={(value) => {
                        setDraft({
                          ...draft,
                          supports_vision:
                            value === "auto" ? null : value === "true",
                        });
                        setResult("");
                      }}
                    >
                      <SelectTrigger aria-labelledby="model-vision-label">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="auto">
                          {text.providerDefault}
                        </SelectItem>
                        <SelectItem value="true">{text.enable}</SelectItem>
                        <SelectItem value="false">{text.disable}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </details>
            </fieldset>
          </div>
          {result && (
            <p role="status" className="text-sm">
              {result}
            </p>
          )}
          <DialogFooter className="shrink-0">
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={close}
            >
              {text.cancel}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={
                pending ||
                !provider ||
                !draft.model ||
                missingKey ||
                (provider.custom_endpoint && !draft.base_url)
              }
              onClick={() => void submit(true)}
            >
              {text.test}
            </Button>
            <Button type="submit" disabled={pending || !provider}>
              {pending ? text.working : text.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Settings → Models. The same page as the console's shared catalog, scoped to
 * the signed-in account: anything saved here is private to it.
 */
export function PersonalModelSettingsPage() {
  return <ModelSettingsPage scope="personal" />;
}
