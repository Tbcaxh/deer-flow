import { afterEach, expect, test, rs } from "@rstest/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import {
  ModelPicker,
  ModelPickerContent,
} from "@/components/workspace/model-picker-content";
import {
  getSettingsDialogSnapshot,
  setSettingsDialogOpen,
} from "@/components/workspace/settings/settings-dialog-store";

rs.mock("@/core/auth/AuthProvider", () => ({
  useAuth: () => ({ user: null, isLoading: false }),
}));

rs.mock("@/core/models/use-model-favorites", () => ({
  useModelFavorites: () => ({
    names: [],
    canEdit: false,
    persistence: "memory",
    setFavorite: rs.fn(),
  }),
}));

rs.mock("@/core/i18n/hooks", () => ({
  useI18n: () => ({
    t: {
      modelPicker: {
        title: "Choose a model",
        search: "Search models",
        provider: "Provider",
        allProviders: "All providers",
        noResults: "No matching models",
        recent: "Recently used",
        favorites: "Favorites",
        otherModels: "Other models",
        noModels: "No models available",
        favoriteModel: (displayName: string, name: string) =>
          `Favorite ${displayName} (${name})`,
        sessionOnly: "",
        configure: "Configure custom models",
      },
    },
  }),
}));

afterEach(() => {
  cleanup();
  // The dialog store is module state shared by every entry point, so a test
  // must not leave it open for the next one.
  setSettingsDialogOpen(false);
});

test("the picker opens Settings on the personal models section", () => {
  const onClose = rs.fn();
  render(
    <ModelPicker open>
      <ModelPickerContent
        open
        models={[{ id: "a", name: "a", model: "a", display_name: "A" }]}
        onModelSelect={rs.fn()}
        onClose={onClose}
      />
    </ModelPicker>,
  );

  fireEvent.click(
    screen.getByRole("button", { name: "Configure custom models" }),
  );

  // The picker closes first so the modal dialog does not open under an open
  // popover, then the one shared store selects this account's catalog.
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(getSettingsDialogSnapshot()).toMatchObject({
    open: true,
    section: "models",
  });
});
