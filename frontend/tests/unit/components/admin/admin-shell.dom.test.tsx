import { afterEach, expect, test, rs } from "@rstest/core";
import { cleanup, render, screen } from "@testing-library/react";

import { AdminShell } from "@/components/admin/admin-shell";
import { enUS } from "@/core/i18n/locales/en-US";

const pathname = rs.hoisted(() => ({ value: "/admin/users" }));

rs.mock("next/navigation", () => ({
  usePathname: () => pathname.value,
}));
rs.mock("@/core/i18n/hooks", () => ({ useI18n: () => ({ t: enUS }) }));

afterEach(() => {
  cleanup();
});

test("the console rail links both sections and the way back to the platform", () => {
  pathname.value = "/admin/users";
  render(
    <AdminShell>
      <p>section body</p>
    </AdminShell>,
  );

  const users = screen.getByRole("link", { name: enUS.admin.navUsers });
  expect(users.getAttribute("href")).toBe("/admin/users");
  expect(users.getAttribute("aria-current")).toBe("page");

  const requests = screen.getByRole("link", { name: enUS.admin.navRequests });
  expect(requests.getAttribute("href")).toBe("/admin/requests");
  expect(requests.getAttribute("aria-current")).toBeNull();

  const back = screen.getByRole("link", { name: enUS.admin.backToPlatform });
  expect(back.getAttribute("href")).toBe("/workspace");

  expect(screen.getByText("section body")).toBeTruthy();
});

test("the active marker follows the section being viewed", () => {
  pathname.value = "/admin/requests";
  render(
    <AdminShell>
      <p>section body</p>
    </AdminShell>,
  );

  expect(
    screen
      .getByRole("link", { name: enUS.admin.navRequests })
      .getAttribute("aria-current"),
  ).toBe("page");
  expect(
    screen
      .getByRole("link", { name: enUS.admin.navUsers })
      .getAttribute("aria-current"),
  ).toBeNull();
});
