import { afterEach, expect, test } from "@rstest/core";

import {
  formatDate,
  formatDateTime,
  formatTimeAgo,
  parseTimestamp,
} from "@/core/utils/datetime";

afterEach(() => {
  document.cookie = "locale=; max-age=0; path=/";
});

test("falls back to a known locale for a malformed locale cookie", () => {
  document.cookie = "locale=zh%FF; path=/";
  expect(() => formatTimeAgo(Date.now() - 5_000)).not.toThrow();
});

test("uses the locale from the cookie", () => {
  document.cookie = "locale=zh-CN; path=/";
  expect(formatTimeAgo(Date.now() - 5_000)).toContain("前");
});

test("reads an offset-less gateway stamp as UTC, not as the reader's local time", () => {
  // The reported symptom: a quota ask made minutes earlier showed "07:57" to an
  // operator at UTC+08:00, whose clock said 15:57. `new Date("...T07:57:49")`
  // reads the string as local time; the Gateway means UTC.
  expect(parseTimestamp("2026-12-11T07:57:49").toISOString()).toBe(
    "2026-12-11T07:57:49.000Z",
  );
  // A space separator and fractional seconds take the same path.
  expect(parseTimestamp("2026-12-11 07:57:49.123").toISOString()).toBe(
    "2026-12-11T07:57:49.123Z",
  );
});

test("an explicit offset is honoured instead of overridden", () => {
  // A current Gateway sends the offset; reading it as UTC again would shift it.
  expect(parseTimestamp("2026-12-11T15:57:49+08:00").toISOString()).toBe(
    "2026-12-11T07:57:49.000Z",
  );
});

test("formatted stamps agree with parsing the same moment as explicit UTC", () => {
  const expected = new Date("2026-12-11T07:57:49Z");
  expect(formatDateTime("2026-12-11T07:57:49", "en-US")).toBe(
    expected.toLocaleString("en-US"),
  );
  expect(formatDate("2026-12-11T07:57:49", "en-US")).toBe(
    expected.toLocaleDateString("en-US"),
  );
});

test("an unparseable stamp renders a placeholder instead of Invalid Date", () => {
  expect(formatDateTime("not a timestamp", "en-US")).toBe("-");
  expect(formatDate("", "en-US")).toBe("-");
});
