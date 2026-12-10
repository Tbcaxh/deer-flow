"use client";

import { useCallback, useState } from "react";

/**
 * Runs one console mutation and re-reads the table behind it.
 *
 * Every admin surface reloads after a write instead of patching the row in
 * place: approving a request changes both the request and the account, so a
 * local patch would let the two views disagree until the next load. The hook
 * owns the busy flag and the error line so both pages report failures the same
 * way — a gateway error message when there is one, the caller's fallback
 * otherwise.
 */
export function useAdminAction(
  reload: () => Promise<void>,
  fallbackMessage: string,
) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = useCallback(
    async (action: () => Promise<unknown>) => {
      setBusy(true);
      setError("");
      try {
        await action();
        await reload();
      } catch (err) {
        setError(err instanceof Error ? err.message : fallbackMessage);
      } finally {
        setBusy(false);
      }
    },
    [reload, fallbackMessage],
  );

  return { busy, error, setError, run };
}
