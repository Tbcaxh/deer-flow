import { afterEach, beforeEach, expect, test, rs } from "@rstest/core";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import { AdminUsersPage } from "@/components/admin/admin-users-page";
import { enUS } from "@/core/i18n/locales/en-US";
import {
  loadAdminQuotas,
  setUserQuota,
  type AdminQuotaRow,
} from "@/core/quota/api";

rs.mock("@/core/i18n/hooks", () => ({ useI18n: () => ({ t: enUS }) }));
rs.mock("@/core/auth/admin-users", () => ({
  updateUserAccount: rs.fn(async () => ({})),
}));
rs.mock("@/core/quota/api", () => ({
  loadAdminQuotas: rs.fn(),
  setUserQuota: rs.fn(async () => ({})),
  createAdminUser: rs.fn(async () => ({})),
  resetUserPassword: rs.fn(async () => ({})),
  deleteAdminUser: rs.fn(async () => ({})),
}));

const row: AdminQuotaRow = {
  user_id: "u-1",
  id: "u-1",
  email: "team@example.com",
  system_role: "user",
  disabled: false,
  quota_tokens: 1000,
  quota_period: "monthly",
  used_tokens: 250,
  remaining_tokens: 750,
  window_start: null,
  resets_at: null,
};

beforeEach(() => {
  rs.mocked(loadAdminQuotas).mockResolvedValue([row]);
});
afterEach(() => {
  cleanup();
  rs.clearAllMocks();
});

test("the account table renders the rows the gateway returns", async () => {
  render(<AdminUsersPage />);
  expect(await screen.findByText("team@example.com")).toBeTruthy();
  expect(screen.getByText("user")).toBeTruthy();
  // 250 used of a 1k allowance, formatted compactly.
  expect(screen.getByText("250 / 1.0k")).toBeTruthy();
});

test("editing the allowance saves the typed number for that account", async () => {
  render(<AdminUsersPage />);

  const input = await screen.findByDisplayValue("1000");
  fireEvent.change(input, { target: { value: "2500" } });
  fireEvent.click(screen.getByRole("button", { name: enUS.admin.save }));

  await waitFor(() => {
    expect(rs.mocked(setUserQuota).mock.calls[0]).toEqual([
      "u-1",
      2500,
      "monthly",
    ]);
  });
});
