/**
 * Compact token counts for the console tables. `null` is the stored "no
 * allowance" value, not zero, so it renders as an infinity sign.
 */
export function formatTokens(value: number | null): string {
  if (value === null) return "∞";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}
