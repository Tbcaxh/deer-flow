"use client";

import {
  EyeIcon,
  EyeOffIcon,
  KeyRoundIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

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
import { useI18n } from "@/core/i18n/hooks";
import {
  createOpenPlatformCredential,
  deleteOpenPlatformCredential,
  loadOpenPlatformCredentials,
  revealOpenPlatformToken,
  updateOpenPlatformCredential,
  type OpenPlatformCredential,
} from "@/core/open-platform/api";

import { SettingsSection } from "./settings-section";

type EditorState =
  | { mode: "closed" }
  | { mode: "create" }
  | { mode: "edit"; credential: OpenPlatformCredential };

/**
 * The account's own tokens for external platforms.
 *
 * One credential per platform, owned by the signed-in account: the agent looks
 * the token up by the run's user id, so nothing here is shared with the rest of
 * the deployment. The list shows only the last four characters; the full token
 * is fetched per platform when the owner asks to see it, so loading this page
 * never ships a secret it does not need.
 */
export function OpenPlatformSettingsPage() {
  const { t } = useI18n();
  const copy = t.openPlatform;
  const [rows, setRows] = useState<OpenPlatformCredential[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<EditorState>({ mode: "closed" });
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [revealing, setRevealing] = useState("");

  const reload = useCallback(async () => {
    setError("");
    // A reload may return a different token, so a revealed value is never kept.
    setRevealed({});
    try {
      setRows(await loadOpenPlatformCredentials());
    } catch {
      setError(copy.loadFailed);
    } finally {
      setLoading(false);
    }
  }, [copy.loadFailed]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const toggleReveal = async (credential: OpenPlatformCredential) => {
    const key = credential.platform_key;
    if (revealed[key] !== undefined) {
      setRevealed((previous) => {
        const next = { ...previous };
        delete next[key];
        return next;
      });
      return;
    }
    setRevealing(key);
    setError("");
    try {
      const result = await revealOpenPlatformToken(key);
      setRevealed((previous) => ({ ...previous, [key]: result.token }));
    } catch {
      setError(copy.revealFailed);
    } finally {
      setRevealing("");
    }
  };

  const remove = async (credential: OpenPlatformCredential) => {
    if (!window.confirm(copy.removeConfirm)) return;
    setError("");
    try {
      await deleteOpenPlatformCredential(credential.platform_key);
      await reload();
    } catch {
      setError(copy.removeFailed);
    }
  };

  return (
    <div className="space-y-8">
      <SettingsSection
        title={
          <span className="flex items-center gap-2">
            <KeyRoundIcon className="size-5" />
            {copy.title}
          </span>
        }
        description={copy.description}
      >
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button
              size="sm"
              onClick={() => setEditor({ mode: "create" })}
              className="gap-1"
            >
              <PlusIcon className="size-4" />
              {copy.add}
            </Button>
          </div>

          {error && <p className="text-sm text-red-500">{error}</p>}

          {loading && (
            <p role="status" className="text-muted-foreground text-sm">
              {copy.loading}
            </p>
          )}

          {!loading && rows.length === 0 && (
            <div className="text-muted-foreground space-y-1 rounded-lg border border-dashed p-4 text-sm">
              <p>{copy.empty}</p>
              <p>{copy.emptyPms}</p>
            </div>
          )}

          {rows.length > 0 && (
            <ul className="divide-y rounded-lg border">
              {rows.map((credential) => (
                <li
                  key={credential.platform_key}
                  className="flex flex-wrap items-center gap-3 p-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">
                        {credential.display_name}
                      </span>
                      <code className="bg-muted rounded px-1.5 py-0.5 text-xs">
                        {credential.platform_key}
                      </code>
                    </div>
                    <div
                      className={
                        revealed[credential.platform_key] === undefined
                          ? "text-muted-foreground mt-0.5 truncate text-xs"
                          : "mt-0.5 text-xs"
                      }
                    >
                      {credential.base_url ?? copy.defaultEndpoint}
                      {" · "}
                      {revealed[credential.platform_key] === undefined ? (
                        <>
                          {copy.tokenSaved}
                          {" ••••"}
                          {credential.token_hint}
                        </>
                      ) : (
                        <code className="text-foreground break-all whitespace-pre-wrap">
                          {revealed[credential.platform_key]}
                        </code>
                      )}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={
                      revealed[credential.platform_key] === undefined
                        ? copy.showToken
                        : copy.hideToken
                    }
                    title={
                      revealed[credential.platform_key] === undefined
                        ? copy.showToken
                        : copy.hideToken
                    }
                    disabled={revealing === credential.platform_key}
                    onClick={() => void toggleReveal(credential)}
                  >
                    {revealed[credential.platform_key] === undefined ? (
                      <EyeIcon className="size-4" />
                    ) : (
                      <EyeOffIcon className="size-4" />
                    )}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setEditor({ mode: "edit", credential })}
                  >
                    {copy.edit}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={copy.remove}
                    onClick={() => void remove(credential)}
                  >
                    <Trash2Icon className="size-4" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SettingsSection>

      <CredentialDialog
        state={editor}
        onClose={() => setEditor({ mode: "closed" })}
        onSaved={reload}
      />
    </div>
  );
}

function CredentialDialog({
  state,
  onClose,
  onSaved,
}: {
  state: EditorState;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useI18n();
  const copy = t.openPlatform;
  const editing =
    state.mode === "edit"
      ? state.credential
      : state.mode === "create"
        ? null
        : undefined;

  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [loadingToken, setLoadingToken] = useState(false);

  // Re-seed every time the dialog opens so a cancelled edit never leaks into the
  // next one.
  useEffect(() => {
    if (state.mode === "closed") return;
    setError("");
    setToken("");
    setSaving(false);
    setLoadingToken(false);
    if (state.mode === "edit") {
      setName(state.credential.display_name);
      setKey(state.credential.platform_key);
      setBaseUrl(state.credential.base_url ?? "");
    } else {
      setName("");
      setKey("");
      setBaseUrl("");
    }
  }, [state]);

  if (state.mode === "closed") return null;

  /** Fill the field with the stored token, or clear it again to keep it stored. */
  const toggleStoredToken = async () => {
    if (!editing) return;
    if (token) {
      setToken("");
      return;
    }
    setLoadingToken(true);
    setError("");
    try {
      const result = await revealOpenPlatformToken(editing.platform_key);
      setToken(result.token);
    } catch {
      setError(copy.revealFailed);
    } finally {
      setLoadingToken(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    if (!name.trim() || !key.trim() || (!editing && !token.trim())) {
      setError(copy.required);
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        const renamed = key.trim() !== editing.platform_key;
        await updateOpenPlatformCredential(editing.platform_key, {
          display_name: name.trim(),
          base_url: baseUrl.trim() || null,
          ...(renamed ? { platform_key: key.trim() } : {}),
          ...(token.trim() ? { token: token.trim() } : {}),
        });
      } else {
        await createOpenPlatformCredential({
          platform_key: key.trim(),
          display_name: name.trim(),
          base_url: baseUrl.trim() || null,
          token: token.trim(),
        });
      }
      await onSaved();
      onClose();
    } catch (err) {
      // The server's own wording explains a bad key or a duplicate; a network
      // failure has no message worth showing.
      setError(
        err instanceof Error && err.message ? err.message : copy.saveFailed,
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{editing ? copy.editTitle : copy.addTitle}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={submit}>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">{copy.platformName}</span>
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={copy.platformNamePlaceholder}
              aria-label={copy.platformName}
              autoFocus
            />
          </label>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">{copy.platformKey}</span>
            <Input
              value={key}
              onChange={(event) => setKey(event.target.value)}
              placeholder="pms"
              aria-label={copy.platformKey}
            />
            <span className="text-muted-foreground block text-xs">
              {editing ? copy.platformKeyRenameHint : copy.platformKeyHint}
            </span>
          </label>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">{copy.baseUrl}</span>
            <Input
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
              placeholder={copy.baseUrlPlaceholder}
              aria-label={copy.baseUrl}
            />
            <span className="text-muted-foreground block text-xs">
              {copy.baseUrlHint}
            </span>
          </label>
          <label className="block space-y-1 text-sm">
            <span className="flex items-center justify-between gap-2">
              <span className="font-medium">{copy.token}</span>
              {editing && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2"
                  disabled={loadingToken}
                  aria-label={token ? copy.hideToken : copy.showToken}
                  onClick={() => void toggleStoredToken()}
                >
                  {loadingToken
                    ? copy.loading
                    : token
                      ? copy.hideToken
                      : copy.showToken}
                </Button>
              )}
            </span>
            <Input
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder={editing ? copy.tokenKeepHint : copy.tokenPlaceholder}
              aria-label={copy.token}
              autoComplete="off"
              spellCheck={false}
            />
            {editing && (
              <span className="text-muted-foreground block text-xs">
                {copy.tokenKeepHint}
              </span>
            )}
          </label>
          {error && <p className="text-sm text-red-500">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {copy.cancel}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? copy.saving : copy.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
