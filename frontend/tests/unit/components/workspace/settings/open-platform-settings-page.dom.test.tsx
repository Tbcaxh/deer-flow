import { afterEach, beforeEach, expect, test, rs } from "@rstest/core";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

import { OpenPlatformSettingsPage } from "@/components/workspace/settings/open-platform-settings-page";
import { enUS } from "@/core/i18n/locales/en-US";
import {
  createOpenPlatformCredential,
  loadOpenPlatformCredentials,
  revealOpenPlatformToken,
  updateOpenPlatformCredential,
} from "@/core/open-platform/api";
import type * as Api from "@/core/open-platform/api";

rs.mock("@/core/i18n/hooks", () => ({ useI18n: () => ({ t: enUS }) }));
rs.mock("@/core/open-platform/api", () => ({
  ...(rs.requireActual<typeof Api>("@/core/open-platform/api") as object),
  loadOpenPlatformCredentials: rs.fn(),
  createOpenPlatformCredential: rs.fn(),
  updateOpenPlatformCredential: rs.fn(),
  deleteOpenPlatformCredential: rs.fn(),
  revealOpenPlatformToken: rs.fn(),
}));

const saved = {
  platform_key: "pms",
  display_name: "PMS 项目管理",
  base_url: "https://pms.example.com/api/open/v1",
  token_hint: "9QvQ",
  created_at: 0,
  updated_at: 0,
};

beforeEach(() => {
  rs.mocked(loadOpenPlatformCredentials).mockResolvedValue([saved]);
});
afterEach(() => {
  cleanup();
  rs.clearAllMocks();
});

test("shows the stored token hint and never a full token", async () => {
  render(<OpenPlatformSettingsPage />);

  expect(await screen.findByText("PMS 项目管理")).toBeTruthy();
  expect(screen.getByText(/9QvQ/)).toBeTruthy();
  expect(screen.getByText("pms")).toBeTruthy();
});

test("adding a platform posts the entered values", async () => {
  rs.mocked(loadOpenPlatformCredentials).mockResolvedValue([]);
  rs.mocked(createOpenPlatformCredential).mockResolvedValue(saved);
  render(<OpenPlatformSettingsPage />);

  fireEvent.click(await screen.findByRole("button", { name: /Add platform/i }));

  fireEvent.change(screen.getByLabelText("Platform name"), {
    target: { value: "PMS 项目管理" },
  });
  fireEvent.change(screen.getByLabelText("Platform key"), {
    target: { value: "pms" },
  });
  fireEvent.change(screen.getByLabelText("Token"), {
    target: { value: "pms_secret_9QvQ" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => {
    expect(rs.mocked(createOpenPlatformCredential)).toHaveBeenCalledWith({
      platform_key: "pms",
      display_name: "PMS 项目管理",
      base_url: null,
      token: "pms_secret_9QvQ",
    });
  });
});

test("editing with a blank token keeps the stored one", async () => {
  rs.mocked(updateOpenPlatformCredential).mockResolvedValue(saved);
  render(<OpenPlatformSettingsPage />);

  fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
  // Renaming is allowed, so the key stays editable — but an unchanged key is not
  // sent as a rename.
  expect(screen.getByLabelText("Platform key")).toHaveProperty(
    "disabled",
    false,
  );

  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => {
    expect(rs.mocked(updateOpenPlatformCredential)).toHaveBeenCalledWith(
      "pms",
      {
        display_name: "PMS 项目管理",
        base_url: "https://pms.example.com/api/open/v1",
      },
    );
  });
});

test("renaming a platform sends the new key", async () => {
  rs.mocked(updateOpenPlatformCredential).mockResolvedValue({
    ...saved,
    platform_key: "pms-2",
  });
  render(<OpenPlatformSettingsPage />);

  fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByLabelText("Platform key"), {
    target: { value: "pms-2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => {
    expect(rs.mocked(updateOpenPlatformCredential)).toHaveBeenCalledWith(
      "pms",
      {
        display_name: "PMS 项目管理",
        base_url: "https://pms.example.com/api/open/v1",
        platform_key: "pms-2",
      },
    );
  });
});

test("revealing a token fetches it and then hides it again", async () => {
  rs.mocked(revealOpenPlatformToken).mockResolvedValue({
    platform_key: "pms",
    token: "pms_secret_9QvQ",
  });
  render(<OpenPlatformSettingsPage />);

  fireEvent.click(await screen.findByRole("button", { name: "Show token" }));

  expect(await screen.findByText("pms_secret_9QvQ")).toBeTruthy();
  expect(rs.mocked(revealOpenPlatformToken)).toHaveBeenCalledWith("pms");

  fireEvent.click(screen.getByRole("button", { name: "Hide token" }));

  await waitFor(() => {
    expect(screen.queryByText("pms_secret_9QvQ")).toBeNull();
  });
});

test("the edit dialog can load the stored token into the field", async () => {
  rs.mocked(revealOpenPlatformToken).mockResolvedValue({
    platform_key: "pms",
    token: "pms_secret_9QvQ",
  });
  render(<OpenPlatformSettingsPage />);

  fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
  // The row has a reveal button too, so the dialog's is queried inside it.
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Show token",
    }),
  );

  await waitFor(() => {
    expect(screen.getByLabelText("Token")).toHaveProperty(
      "value",
      "pms_secret_9QvQ",
    );
  });
});

test("requires a key and token when creating", async () => {
  rs.mocked(loadOpenPlatformCredentials).mockResolvedValue([]);
  render(<OpenPlatformSettingsPage />);

  fireEvent.click(await screen.findByRole("button", { name: /Add platform/i }));
  fireEvent.change(screen.getByLabelText("Platform name"), {
    target: { value: "PMS" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  expect(await screen.findByText(/required/i)).toBeTruthy();
  expect(rs.mocked(createOpenPlatformCredential)).not.toHaveBeenCalled();
});
