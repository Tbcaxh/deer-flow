import { afterEach, expect, test, rs } from "@rstest/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";

import {
  SettingsDialog,
  type SettingsSection,
} from "@/components/workspace/settings/settings-dialog";
import { enUS } from "@/core/i18n/locales/en-US";

rs.mock("@/core/i18n/hooks", () => ({ useI18n: () => ({ t: enUS }) }));

afterEach(() => {
  cleanup();
  rs.clearAllMocks();
});

function mountDialog(section?: SettingsSection) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <SettingsDialog open defaultSection={section} />
    </QueryClientProvider>,
  );
}

// The console became its own surface at `/admin`, so the dialog must not offer
// it as a section: account work no longer shares a dialog with personal
// preferences, and the nav entry that used to be here moved to the sidebar.
// The `models` section is *not* that console surface: it edits the signed-in
// account's own catalog, while `/admin/models` still edits the shared one.
test("the settings dialog no longer lists an administration section", () => {
  mountDialog("appearance");
  expect(screen.queryByRole("button", { name: enUS.admin.title })).toBeNull();
  expect(
    screen.getByRole("button", { name: enUS.settings.sections.appearance }),
  ).toBeTruthy();
});

test("the dialog offers the personal models section beside external systems", () => {
  mountDialog("appearance");

  expect(
    screen.getByRole("button", { name: enUS.settings.sections.openPlatform }),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", { name: enUS.settings.sections.models }),
  ).toBeTruthy();
});
