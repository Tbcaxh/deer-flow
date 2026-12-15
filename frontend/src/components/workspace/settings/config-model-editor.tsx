"use client";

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
import { useI18n } from "@/core/i18n/hooks";
import {
  configModelDraft,
  configModelPatch,
  normalizeBaseURL,
  resetConfigModel,
  saveConfigModel,
  testConfigModel,
  type ConfigModel,
  type SaveConfigModelRequest,
} from "@/core/models/management";

import { modelManagementError } from "./model-management-error";

/**
 * The editor for a model declared in `config.yaml`.
 *
 * A separate dialog from the managed one because this edit is a *patch*: the
 * provider is fixed by the file (it names its own adapter and body parameters),
 * and everything the form does not show keeps running as written. The row that
 * opens this also offers disable and reset; reset is the only way to drop a
 * replacement key, so it stays visible here as well.
 */
export function ConfigModelEditor({
  model,
  close,
  saved,
}: {
  model: ConfigModel;
  close: () => void;
  saved: () => Promise<void>;
}) {
  const { t } = useI18n();
  const text = t.settings.models;
  const [draft, setDraft] = useState(() => configModelDraft(model));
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

  function body(): SaveConfigModelRequest {
    const key = draft.api_key?.trim();
    return {
      config: {
        ...configModelPatch(draft),
        ...(key ? { api_key: key } : {}),
      },
      expected_revision: model.revision,
    };
  }

  async function submit(sendProbe: boolean) {
    setPending(true);
    setResult("");
    try {
      if (sendProbe) {
        abort.current = new AbortController();
        const response = await testConfigModel(
          model.name,
          body(),
          abort.current.signal,
        );
        if (active.current) setResult(text[response.message]);
      } else {
        await saveConfigModel(model.name, body());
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

  async function reset() {
    if (!window.confirm(text.resetConfigConfirm)) return;
    setPending(true);
    setResult("");
    try {
      await resetConfigModel(model.name);
      await saved();
      if (active.current) {
        toast.success(text.resetConfigDone);
        close();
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
          <DialogTitle>{text.edit}</DialogTitle>
          <DialogDescription>{text.configDescription}</DialogDescription>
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
              <label className="block space-y-1">
                <span>{text.name}</span>
                <Input value={model.name} disabled />
              </label>
              <label className="block space-y-1">
                <span>{text.endpoint}</span>
                <Input
                  value={draft.base_url}
                  placeholder={text.configEndpointHint}
                  onChange={(event) =>
                    setDraft({ ...draft, base_url: event.target.value })
                  }
                  onBlur={(event) => {
                    // A pasted full endpoint would make the client request
                    // `/chat/completions` twice; trim it here as the Gateway does.
                    const trimmed = normalizeBaseURL(event.target.value);
                    if (trimmed !== event.target.value)
                      setDraft({ ...draft, base_url: trimmed });
                  }}
                />
              </label>
              <label className="block space-y-1">
                <span>{text.apiKey}</span>
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={draft.api_key ?? ""}
                  placeholder={text.configKeepKey}
                  onChange={(event) => {
                    setDraft({ ...draft, api_key: event.target.value });
                    setResult("");
                  }}
                />
              </label>
              <label className="block space-y-1">
                <span>{text.modelId}</span>
                <Input
                  required
                  maxLength={200}
                  value={draft.model}
                  onChange={(event) => {
                    setDraft({ ...draft, model: event.target.value });
                    setResult("");
                  }}
                />
              </label>
              <label className="block space-y-1">
                <span>{text.displayName}</span>
                <Input
                  maxLength={100}
                  value={draft.display_name}
                  placeholder={model.display_name}
                  onChange={(event) =>
                    setDraft({ ...draft, display_name: event.target.value })
                  }
                />
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.enabled}
                  onChange={(event) => {
                    setDraft({ ...draft, enabled: event.target.checked });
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
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      context_window: event.target.value
                        ? Number(event.target.value)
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
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      max_tokens: event.target.value
                        ? Number(event.target.value)
                        : null,
                    })
                  }
                />
              </label>
              <div className="space-y-1">
                <label id="config-model-vision-label">{text.vision}</label>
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
                  <SelectTrigger aria-labelledby="config-model-vision-label">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">{text.providerDefault}</SelectItem>
                    <SelectItem value="true">{text.enable}</SelectItem>
                    <SelectItem value="false">{text.disable}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </fieldset>
          </div>
          {result && (
            <p role="status" className="text-sm">
              {result}
            </p>
          )}
          <DialogFooter className="shrink-0">
            {model.overridden && (
              <Button
                type="button"
                variant="ghost"
                disabled={pending}
                onClick={() => void reset()}
              >
                {text.resetConfig}
              </Button>
            )}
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
              disabled={pending || !draft.model.trim()}
              onClick={() => void submit(true)}
            >
              {text.test}
            </Button>
            <Button type="submit" disabled={pending || !draft.model.trim()}>
              {pending ? text.working : text.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
