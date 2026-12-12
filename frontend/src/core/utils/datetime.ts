import { formatDistanceToNow } from "date-fns";
import { enUS as dateFnsEnUS, zhCN as dateFnsZhCN } from "date-fns/locale";

import { detectLocale, normalizeLocale, type Locale } from "@/core/i18n";
import { getLocaleFromCookie } from "@/core/i18n/cookies";

function getDateFnsLocale(locale: Locale) {
  switch (locale) {
    case "zh-CN":
      return dateFnsZhCN;
    case "en-US":
    default:
      return dateFnsEnUS;
  }
}

export function formatTimeAgo(date: Date | string | number, locale?: Locale) {
  const savedLocale = locale ?? getLocaleFromCookie();
  const effectiveLocale =
    (savedLocale ? normalizeLocale(savedLocale) : null) ??
    // Fallback when cookie is missing (or on first render)
    detectLocale();
  // Guard against invalid/empty timestamps (e.g. a backend returning "" for
  // lastUpdated when there are no memories) -- date-fns would throw
  // "Invalid time value" on `new Date("")`. Return a neutral placeholder.
  const parsed = parseTimestamp(date);
  if (Number.isNaN(parsed.getTime())) {
    return "-";
  }
  return formatDistanceToNow(parsed, {
    addSuffix: true,
    locale: getDateFnsLocale(effectiveLocale),
  });
}

/**
 * ISO 8601 date-time with no zone designator: "2026-12-11T07:57:49" (or with a
 * space separator, or fractional seconds).
 */
const OFFSETLESS_ISO = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

/**
 * Parse a Gateway timestamp as the instant it names.
 *
 * The Gateway writes UTC. `new Date("2026-12-11T07:57:49")` does *not* do that:
 * ECMAScript reads a date-time string without a zone designator as local time,
 * so a reader at UTC+08:00 saw an ask made minutes earlier stamped "07:57"
 * instead of "15:57". The Gateway now emits an explicit offset, but it and this
 * bundle deploy separately, so an offset-less value is read as UTC here too
 * rather than trusted to mean "whatever the browser's clock says".
 */
export function parseTimestamp(value: Date | string | number): Date {
  if (value instanceof Date) return value;
  if (typeof value === "number") return new Date(value);
  const trimmed = value.trim();
  if (OFFSETLESS_ISO.test(trimmed)) {
    return new Date(`${trimmed.replace(" ", "T")}Z`);
  }
  return new Date(trimmed);
}

/** An absolute date and time in the reader's language, e.g. "2026/12/11 15:57:49". */
export function formatDateTime(
  value: Date | string | number,
  locale?: Locale,
): string {
  const parsed = parseTimestamp(value);
  if (Number.isNaN(parsed.getTime())) return "-";
  return parsed.toLocaleString(locale);
}

/** Just the calendar day of an absolute timestamp, in the reader's language. */
export function formatDate(
  value: Date | string | number,
  locale?: Locale,
): string {
  const parsed = parseTimestamp(value);
  if (Number.isNaN(parsed.getTime())) return "-";
  return parsed.toLocaleDateString(locale);
}
