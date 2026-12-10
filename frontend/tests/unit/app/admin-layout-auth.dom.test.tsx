import { afterEach, expect, test, rs } from "@rstest/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

const redirect = rs.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT ${url}`);
});

const replace = rs.fn();
// Next's app router object is stable across renders; a fresh object per call
// would re-run every effect that depends on it.
const router = { replace, push: rs.fn() };

rs.mock("next/navigation", () => ({
  usePathname: () => "/admin/users",
  useRouter: () => router,
  redirect: (url: string) => redirect(url),
}));
rs.mock("@/core/auth/server", () => ({ getServerSideUser: rs.fn() }));
rs.mock("@/core/i18n/server", () => ({
  detectLocaleServer: async () => "en-US",
}));
rs.mock("@/core/i18n/context", () => ({
  I18nProvider: ({ children }: { children: ReactNode }) => children,
}));
rs.mock("@/core/i18n/hooks", () => ({ useI18n: () => ({ t: enUS }) }));
rs.mock("@/core/auth/AuthProvider", () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => ({ user: null }),
}));

import AdminLayout from "@/app/admin/layout";
import { getServerSideUser } from "@/core/auth/server";
import type { AuthResult, User } from "@/core/auth/types";
import { enUS } from "@/core/i18n/locales/en-US";

const admin: User = {
  id: "u-admin",
  email: "ops@example.com",
  system_role: "admin",
  needs_setup: false,
  oauth_provider: null,
};
const plainUser: User = { ...admin, id: "u-1", system_role: "user" };

afterEach(() => {
  cleanup();
  rs.clearAllMocks();
});

function renderLayout(result: AuthResult) {
  rs.mocked(getServerSideUser).mockResolvedValue(result);
  return AdminLayout({ children: <p>console body</p> });
}

test("an administrator lands on the console", async () => {
  render(await renderLayout({ tag: "authenticated", user: admin }));
  expect(screen.getByText("console body")).toBeTruthy();
  expect(
    screen.getByRole("link", { name: enUS.admin.backToPlatform }),
  ).toBeTruthy();
});

test("a signed-in non-admin is sent back to the platform", async () => {
  await expect(
    renderLayout({ tag: "authenticated", user: plainUser }),
  ).rejects.toThrow("NEXT_REDIRECT /workspace");
});

test("a signed-out visitor is redirected to login from the browser", async () => {
  render(await renderLayout({ tag: "unauthenticated" }));
  // WorkspaceLoginRedirect carries the current path into `next`; the layout
  // itself renders nothing.
  expect(screen.queryByText("console body")).toBeNull();
});
