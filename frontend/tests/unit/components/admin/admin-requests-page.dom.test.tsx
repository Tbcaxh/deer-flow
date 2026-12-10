import { afterEach, beforeEach, expect, test, rs } from "@rstest/core";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import { AdminRequestsPage } from "@/components/admin/admin-requests-page";
import { enUS } from "@/core/i18n/locales/en-US";
import {
  decideQuotaRequest,
  loadQuotaRequests,
  type QuotaRequest,
} from "@/core/quota/api";

rs.mock("@/core/i18n/hooks", () => ({ useI18n: () => ({ t: enUS }) }));
rs.mock("@/core/quota/api", () => ({
  loadQuotaRequests: rs.fn(),
  decideQuotaRequest: rs.fn(async () => ({})),
}));

const pending: QuotaRequest = {
  id: "r-1",
  user_id: "u-1",
  user_email: "asker@example.com",
  user_deleted: false,
  requested_tokens: 5000,
  reason: "More room for the release week",
  status: "pending",
  granted_tokens: null,
  decided_by: null,
  decided_by_email: null,
  decided_at: null,
  created_at: "2026-01-02T03:04:05Z",
};

const rejected: QuotaRequest = {
  ...pending,
  id: "r-2",
  user_email: "other@example.com",
  status: "rejected",
  requested_tokens: 100,
};

beforeEach(() => {
  rs.mocked(loadQuotaRequests).mockResolvedValue([pending, rejected]);
});
afterEach(() => {
  cleanup();
  rs.clearAllMocks();
});

test("the inbox opens on pending requests and counts every status", async () => {
  render(<AdminRequestsPage />);

  expect(await screen.findByText("asker@example.com")).toBeTruthy();
  // The rejected request is behind its chip, not in the pending list.
  expect(screen.queryByText("other@example.com")).toBeNull();

  fireEvent.click(
    screen.getByRole("button", { name: new RegExp(enUS.admin.statusAll) }),
  );
  expect(await screen.findByText("other@example.com")).toBeTruthy();
});

test("approving grants the requested amount", async () => {
  render(<AdminRequestsPage />);

  fireEvent.click(
    await screen.findByRole("button", { name: enUS.admin.approve }),
  );

  await waitFor(() => {
    expect(rs.mocked(decideQuotaRequest).mock.calls[0]).toEqual([
      "r-1",
      true,
      5000,
    ]);
  });
});
