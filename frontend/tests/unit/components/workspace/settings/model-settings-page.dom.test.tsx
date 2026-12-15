import { afterEach, beforeEach, expect, test, rs } from "@rstest/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import {
  ModelSettingsPage,
  PersonalModelSettingsPage,
} from "@/components/workspace/settings/model-settings-page";
import { GatewayApiError } from "@/core/api/errors";
import { useAuth } from "@/core/auth/AuthProvider";
import { enUS } from "@/core/i18n/locales/en-US";
import { loadModels } from "@/core/models/api";
import { useModels } from "@/core/models/hooks";
import type * as Management from "@/core/models/management";
import {
  loadManagedModels,
  loadManagedModelProviders,
  modelDraft,
  resetConfigModel,
  saveConfigModel,
  saveManagedModel,
  testConfigModel,
  testManagedModel,
  type ConfigModel,
  type ManagedModel,
} from "@/core/models/management";
import {
  deletePersonalModel,
  loadPersonalModels,
  loadPersonalModelProviders,
  savePersonalModel,
} from "@/core/models/personal-models";
import { isStaticWebsiteOnly } from "@/core/static-mode";

rs.mock("@/core/models/api", () => ({ loadModels: rs.fn() }));
rs.mock("@/core/static-mode", () => ({ isStaticWebsiteOnly: rs.fn() }));
rs.mock("@/core/auth/AuthProvider", () => ({ useAuth: rs.fn() }));
rs.mock("@/core/i18n/hooks", () => ({ useI18n: () => ({ t: enUS }) }));
rs.mock("@/core/models/management", () => ({
  ...rs.requireActual<typeof Management>("@/core/models/management"),
  loadManagedModels: rs.fn(),
  loadManagedModelProviders: rs.fn(),
  saveManagedModel: rs.fn(),
  testManagedModel: rs.fn(),
  saveConfigModel: rs.fn(),
  testConfigModel: rs.fn(),
  resetConfigModel: rs.fn(),
}));
rs.mock("@/core/models/personal-models", () => ({
  loadPersonalModels: rs.fn(),
  loadPersonalModelProviders: rs.fn(),
  savePersonalModel: rs.fn(),
  testPersonalModel: rs.fn(),
  deletePersonalModel: rs.fn(),
}));

const existing: ManagedModel = {
  ...modelDraft(),
  name: "custom",
  provider: "openai-compatible",
  model: "test",
  base_url: "https://example.com/v1",
  display_name: "Custom",
  source: "managed",
  has_api_key: true,
  revision: "v1",
};
const personalEntry: ManagedModel = {
  ...existing,
  name: "personal-custom",
  display_name: "Personal Custom",
  source: "personal",
  revision: "p1",
};
/** A model declared in config.yaml: the console edits it as a patch. */
const configEntry: ConfigModel = {
  name: "glm-5.3-flash",
  display_name: "GLM-5.3-Flash",
  model: "glm-5.3-flash",
  source: "config",
  editable: true,
  overridden: false,
  revision: null,
  enabled: true,
  provider: "config",
  base_url: "https://gateway.example.com/v1",
  has_api_key: true,
  context_window: 1000000,
  max_tokens: 131072,
  supports_vision: true,
};
const auth = (role: "admin" | "user") =>
  ({ user: { id: "admin-id", system_role: role } }) as ReturnType<
    typeof useAuth
  >;

beforeEach(() => {
  rs.mocked(isStaticWebsiteOnly).mockReturnValue(false);
  rs.mocked(loadModels).mockResolvedValue({
    models: [],
    token_usage: { enabled: false },
  });
  rs.mocked(useAuth).mockReturnValue(auth("admin"));
  rs.mocked(loadManagedModelProviders).mockResolvedValue({
    providers: [
      {
        id: "openai",
        display_name: "OpenAI",
        requires_api_key: true,
        custom_endpoint: false,
      },
      {
        id: "anthropic",
        display_name: "Anthropic",
        requires_api_key: true,
        custom_endpoint: false,
      },
      {
        id: "openai-compatible",
        display_name: "Custom OpenAI-compatible",
        requires_api_key: false,
        custom_endpoint: true,
      },
    ],
  });
  rs.mocked(loadManagedModels).mockResolvedValue({ models: [existing] });
  rs.mocked(saveManagedModel).mockResolvedValue({
    ...existing,
    revision: "v2",
  });
  rs.mocked(loadPersonalModels).mockResolvedValue({ models: [personalEntry] });
  rs.mocked(loadPersonalModelProviders).mockResolvedValue({
    providers: [
      {
        id: "openai-compatible",
        display_name: "Custom OpenAI-compatible",
        requires_api_key: false,
        custom_endpoint: true,
      },
    ],
  });
  rs.mocked(savePersonalModel).mockResolvedValue({
    ...personalEntry,
    revision: "p2",
  });
});
afterEach(() => {
  cleanup();
  rs.clearAllMocks();
});

function CurrentModelPicker() {
  const { models } = useModels();
  return (
    <select aria-label="Chat model picker">
      {models.map((model) => (
        <option key={model.name}>{model.display_name ?? model.name}</option>
      ))}
    </select>
  );
}

function mount(withPicker = false, scope: "shared" | "personal" = "shared") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(["models"], {
    models: [],
    token_usage: { enabled: false },
  });
  render(
    <QueryClientProvider client={client}>
      {scope === "personal" ? (
        <PersonalModelSettingsPage />
      ) : (
        <ModelSettingsPage />
      )}
      {withPicker && <CurrentModelPicker />}
    </QueryClientProvider>,
  );
  return client;
}

test("non-admin cannot load credentials configuration or add models", () => {
  rs.mocked(useAuth).mockReturnValue(auth("user"));
  mount();
  expect(screen.queryByRole("button", { name: "Add model" })).toBeNull();
  expect(loadManagedModels).not.toHaveBeenCalled();
  expect(loadManagedModelProviders).not.toHaveBeenCalled();
});

test("editing preserves saved key and refreshes chat catalog after saving", async () => {
  const client = mount();
  fireEvent.click(await screen.findByRole("button", { name: "Edit model" }));
  const input = screen.getByLabelText<HTMLInputElement>("API Key");
  expect(input.value).toBe("");
  fireEvent.change(screen.getByLabelText("Display name"), {
    target: { value: "Updated" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saveManagedModel).toHaveBeenCalledTimes(1));
  expect(rs.mocked(saveManagedModel).mock.calls[0]?.[0]).toMatchObject({
    config: { display_name: "Updated" },
    expected_revision: "v1",
  });
  expect(
    rs.mocked(saveManagedModel).mock.calls[0]?.[0].config,
  ).not.toHaveProperty("api_key");
  await waitFor(() =>
    expect(client.getQueryState(["models"])?.isInvalidated).toBe(true),
  );
});

test("failed save keeps draft open and displays conflict", async () => {
  rs.mocked(saveManagedModel).mockRejectedValueOnce(
    new Error("Model changed; reload before saving"),
  );
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Edit model" }));
  fireEvent.change(screen.getByLabelText<HTMLInputElement>("API Key"), {
    target: { value: "replacement" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(
    await screen.findByText("Model changed; reload before saving"),
  ).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>("API Key").value).toBe(
    "replacement",
  );
});

test("connection test never saves and supports explicit key removal", async () => {
  rs.mocked(testManagedModel).mockResolvedValueOnce({
    ok: true,
    message: "success",
  });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Edit model" }));
  fireEvent.click(screen.getByLabelText("Remove the saved API key"));
  fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
  expect(await screen.findByText(enUS.settings.models.success)).toBeTruthy();
  expect(rs.mocked(testManagedModel).mock.calls[0]?.[0].config.api_key).toBe(
    "",
  );
  expect(saveManagedModel).not.toHaveBeenCalled();
});

test("new preset needs only provider, API key and arbitrary model ID", async () => {
  const client = mount();
  await waitFor(() =>
    expect(
      screen
        .getByRole("button", { name: "Add model" })
        .hasAttribute("disabled"),
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Add model" }));
  expect(screen.getByRole("combobox", { name: "Provider" })).toHaveProperty(
    "value",
    "openai",
  );
  expect(screen.queryByLabelText("Base URL")).toBeNull();
  expect(screen.queryByLabelText("Unique name")).toBeNull();
  fireEvent.change(screen.getByLabelText("API Key"), {
    target: { value: "test-key" },
  });
  fireEvent.change(screen.getByLabelText("Model ID"), {
    target: { value: "org/任意 model" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saveManagedModel).toHaveBeenCalledTimes(1));
  const body = rs.mocked(saveManagedModel).mock.calls[0]![0];
  expect(body.config).toMatchObject({
    provider: "openai",
    api_key: "test-key",
    model: "org/任意 model",
    enabled: true,
  });
  expect(body.config).not.toHaveProperty("base_url");
  await waitFor(() =>
    expect(client.getQueryState(["models"])?.isInvalidated).toBe(true),
  );
});

async function selectProvider(name: string) {
  const option = await screen.findByRole("option", { name });
  fireEvent.change(screen.getByRole("combobox", { name: "Provider" }), {
    target: { value: option.getAttribute("value") },
  });
}

test("switching providers clears test status and cannot reuse a saved key", async () => {
  rs.mocked(testManagedModel).mockResolvedValue({
    ok: true,
    message: "success",
  });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Edit model" }));
  fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
  await screen.findByText(enUS.settings.models.success);
  await selectProvider("Anthropic");
  expect(screen.queryByText(enUS.settings.models.success)).toBeNull();
  expect(screen.queryByLabelText("Base URL")).toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>("API Key").value).toBe("");
  expect(
    screen.queryByPlaceholderText(enUS.settings.models.keepKey),
  ).toBeNull();
  fireEvent.change(screen.getByLabelText("API Key"), {
    target: { value: "new-provider-key" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saveManagedModel).toHaveBeenCalledTimes(1));
  expect(rs.mocked(saveManagedModel).mock.calls[0]![0]).toMatchObject({
    config: {
      name: "custom",
      provider: "anthropic",
      api_key: "new-provider-key",
    },
    expected_revision: "v1",
  });
  expect(
    rs.mocked(saveManagedModel).mock.calls[0]![0].config,
  ).not.toHaveProperty("base_url");
});

test("reverting a provider switch preserves the saved key", async () => {
  rs.mocked(loadManagedModels).mockResolvedValue({
    models: [{ ...existing, provider: "openai", base_url: null }],
  });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Edit model" }));
  await selectProvider("Anthropic");
  await selectProvider("OpenAI");

  expect(screen.queryByText(enUS.settings.models.providerChanged)).toBeNull();
  expect(
    screen.getByPlaceholderText(enUS.settings.models.keepKey),
  ).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saveManagedModel).toHaveBeenCalledTimes(1));
  expect(
    rs.mocked(saveManagedModel).mock.calls[0]![0].config,
  ).not.toHaveProperty("api_key");
});

test("custom endpoint is separate and allows no authentication", async () => {
  mount();
  await waitFor(() =>
    expect(
      screen
        .getByRole("button", { name: "Add model" })
        .hasAttribute("disabled"),
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Add model" }));
  await selectProvider("Custom");
  fireEvent.change(screen.getByLabelText("Base URL"), {
    target: { value: "http://localhost:9000/v1" },
  });
  fireEvent.change(screen.getByLabelText("Model ID"), {
    target: { value: "local-model" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saveManagedModel).toHaveBeenCalledTimes(1));
  expect(rs.mocked(saveManagedModel).mock.calls[0]![0].config).toMatchObject({
    provider: "openai-compatible",
    base_url: "http://localhost:9000/v1",
  });
});

test("reverting a custom endpoint edit preserves the saved key", async () => {
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Edit model" }));
  const endpoint = screen.getByLabelText("Base URL");
  fireEvent.change(endpoint, {
    target: { value: "https://other.example.com/v1" },
  });
  fireEvent.change(endpoint, {
    target: { value: existing.base_url },
  });

  expect(screen.queryByText(enUS.settings.models.providerChanged)).toBeNull();
  expect(
    screen.getByPlaceholderText(enUS.settings.models.keepKey),
  ).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saveManagedModel).toHaveBeenCalledTimes(1));
  expect(
    rs.mocked(saveManagedModel).mock.calls[0]![0].config,
  ).not.toHaveProperty("api_key");
});

test("preset edits retain stable ID, leave key blank and preserve advanced overrides", async () => {
  rs.mocked(loadManagedModels).mockResolvedValue({
    models: [
      {
        ...existing,
        provider: "openai",
        base_url: null,
        context_window: 12345,
        supports_vision: true,
      },
    ],
  });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Edit model" }));
  expect(screen.getByLabelText<HTMLInputElement>("Unique name").disabled).toBe(
    true,
  );
  expect(screen.queryByLabelText("Base URL")).toBeNull();
  fireEvent.change(screen.getByLabelText("Model ID"), {
    target: { value: "new/arbitrary-model" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saveManagedModel).toHaveBeenCalledTimes(1));
  expect(rs.mocked(saveManagedModel).mock.calls[0]![0].config).toMatchObject({
    name: "custom",
    model: "new/arbitrary-model",
    supports_vision: true,
    context_window: 12345,
  });
  expect(
    rs.mocked(saveManagedModel).mock.calls[0]![0].config,
  ).not.toHaveProperty("api_key");
});

test("preset key clearing requires disabling and does not save a password mask", async () => {
  rs.mocked(loadManagedModels).mockResolvedValue({
    models: [{ ...existing, provider: "openai", base_url: null }],
  });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Edit model" }));
  fireEvent.click(screen.getByLabelText("Remove the saved API key"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(
    await screen.findByText(enUS.settings.models.missing_api_key),
  ).toBeTruthy();
  expect(saveManagedModel).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Enabled"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saveManagedModel).toHaveBeenCalledTimes(1));
  expect(rs.mocked(saveManagedModel).mock.calls[0]![0].config).toMatchObject({
    api_key: "",
    enabled: false,
  });
});

test("enable/disable uses the existing revision and invalidates both catalogs", async () => {
  const client = mount();
  fireEvent.click(await screen.findByRole("button", { name: "Disable" }));
  await waitFor(() => expect(saveManagedModel).toHaveBeenCalledTimes(1));
  expect(rs.mocked(saveManagedModel).mock.calls[0]![0]).toMatchObject({
    config: { name: "custom", enabled: false },
    expected_revision: "v1",
  });
  expect(
    rs.mocked(saveManagedModel).mock.calls[0]![0].config,
  ).not.toHaveProperty("api_key");
  await waitFor(() =>
    expect(client.getQueryState(["models"])?.isInvalidated).toBe(true),
  );
  expect(loadManagedModels).toHaveBeenCalledTimes(2);
});

test("provider loading failures are visible and retryable", async () => {
  rs.mocked(loadManagedModelProviders).mockRejectedValueOnce(
    new Error("offline"),
  );
  mount();
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(
    screen.getByRole<HTMLButtonElement>("button", { name: "Add model" })
      .disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Reload" }));
  await waitFor(() =>
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Add model" })
        .disabled,
    ).toBe(false),
  );
});

test("test failures display localized protocol feedback without saving", async () => {
  rs.mocked(testManagedModel).mockResolvedValueOnce({
    ok: false,
    message: "authentication_failed",
  });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Edit model" }));
  fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
  expect(
    await screen.findByText(enUS.settings.models.authentication_failed),
  ).toBeTruthy();
  expect(saveManagedModel).not.toHaveBeenCalled();
});

test("saving refreshes an active existing model selector", async () => {
  mount(true);
  fireEvent.click(await screen.findByRole("button", { name: "Edit model" }));
  rs.mocked(loadModels).mockResolvedValue({
    models: [
      {
        name: "custom",
        model: "test",
        display_name: "Updated picker model",
        id: "custom",
        supports_thinking: false,
        supports_reasoning_effort: false,
      },
    ],
    token_usage: { enabled: false },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(
    await screen.findByRole("option", { name: "Updated picker model" }),
  ).toBeTruthy();
  expect(loadModels).toHaveBeenCalled();
  expect(loadManagedModels).toHaveBeenCalledTimes(2);
});

test("static mode does not request management or provider metadata", () => {
  rs.mocked(isStaticWebsiteOnly).mockReturnValue(true);
  mount();
  expect(loadManagedModels).not.toHaveBeenCalled();
  expect(loadManagedModelProviders).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Add model" })).toBeNull();
});

test("revision/name conflicts are localized and the unsaved draft survives", async () => {
  rs.mocked(saveManagedModel).mockRejectedValueOnce(
    new GatewayApiError({
      message: "private server detail",
      rawMessage: "private server detail",
      status: 409,
      code: null,
      params: {},
    }),
  );
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Edit model" }));
  fireEvent.change(screen.getByLabelText("Model ID"), {
    target: { value: "draft-model" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(
    await screen.findByText(enUS.settings.models.revisionConflict),
  ).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>("Model ID").value).toBe(
    "draft-model",
  );
  expect(screen.queryByText("private server detail")).toBeNull();
});

test("a pasted full chat endpoint is saved as its base URL", async () => {
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Edit model" }));
  fireEvent.change(screen.getByLabelText("Base URL"), {
    target: { value: "https://newapi.example.com:13001/v1/chat/completions" },
  });
  fireEvent.blur(screen.getByLabelText("Base URL"));
  expect(screen.getByLabelText<HTMLInputElement>("Base URL").value).toBe(
    "https://newapi.example.com:13001/v1",
  );
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saveManagedModel).toHaveBeenCalledTimes(1));
  expect(rs.mocked(saveManagedModel).mock.calls[0]![0].config).toMatchObject({
    base_url: "https://newapi.example.com:13001/v1",
  });
});

test("changing a custom destination clears its key without losing model settings", async () => {
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Edit model" }));
  fireEvent.change(screen.getByLabelText("API Key"), {
    target: { value: "draft-key" },
  });
  fireEvent.change(screen.getByLabelText("Base URL"), {
    target: { value: "https://other.example/v1" },
  });
  expect(screen.getByLabelText("API Key")).toHaveProperty("value", "");
  expect(screen.queryByLabelText("Remove the saved API key")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saveManagedModel).toHaveBeenCalledTimes(1));
  expect(rs.mocked(saveManagedModel).mock.calls[0]![0]).toMatchObject({
    config: {
      name: existing.name,
      model: existing.model,
      base_url: "https://other.example/v1",
    },
    expected_revision: existing.revision,
  });
  expect(
    rs.mocked(saveManagedModel).mock.calls[0]![0].config,
  ).not.toHaveProperty("api_key");
});

// ── Personal scope (Settings → Models) ─────────────────────────────────────
// The same page serves both scopes; these pin the differences: a plain account
// may write its own catalog, and the shared console endpoints stay untouched.

test("a signed-in account manages its own catalog without admin rights", async () => {
  rs.mocked(useAuth).mockReturnValue({
    user: { id: "user-id", system_role: "user" },
  } as ReturnType<typeof useAuth>);
  mount(false, "personal");

  expect(
    await screen.findByRole("button", { name: "Add my model" }),
  ).toBeTruthy();
  expect(await screen.findByText("Personal Custom")).toBeTruthy();
  expect(loadPersonalModels).toHaveBeenCalled();
  expect(loadManagedModels).not.toHaveBeenCalled();
});

test("a signed-out visit asks the visitor to sign in and loads nothing", () => {
  rs.mocked(useAuth).mockReturnValue({
    user: null,
  } as ReturnType<typeof useAuth>);
  mount(false, "personal");

  expect(
    screen.getByText(enUS.settings.personalModels.signInRequired),
  ).toBeTruthy();
  expect(loadPersonalModels).not.toHaveBeenCalled();
});

test("deleting a personal model confirms, calls the personal API and refreshes chat", async () => {
  rs.mocked(useAuth).mockReturnValue({
    user: { id: "user-id", system_role: "user" },
  } as ReturnType<typeof useAuth>);
  const confirm = rs.spyOn(window, "confirm").mockReturnValue(true);
  const client = mount(false, "personal");

  fireEvent.click(await screen.findByRole("button", { name: "Delete" }));

  await waitFor(() =>
    expect(deletePersonalModel).toHaveBeenCalledWith("personal-custom"),
  );
  expect(client.getQueryState(["models"])?.isInvalidated).toBe(true);
  confirm.mockRestore();
});

// ── config.yaml models ─────────────────────────────────────────────────────
// The file's models are editable and disableable from the same list. The edit is
// a patch stored beside the catalog, so the dialog shows only the fields the
// console may change and never rewrites config.yaml.

test("a config.yaml model can be disabled from its row", async () => {
  rs.mocked(loadManagedModels).mockResolvedValue({ models: [configEntry] });
  mount();

  fireEvent.click(await screen.findByRole("button", { name: "Disable" }));

  await waitFor(() => expect(saveConfigModel).toHaveBeenCalledTimes(1));
  // Only `enabled` is sent, so a toggle cannot drop an earlier edit.
  expect(rs.mocked(saveConfigModel).mock.calls[0]).toEqual([
    "glm-5.3-flash",
    {
      config: { name: "glm-5.3-flash", enabled: false },
      expected_revision: null,
    },
  ]);
});

test("editing a config.yaml model posts a patch and keeps the key untouched", async () => {
  rs.mocked(loadManagedModels).mockResolvedValue({
    models: [{ ...configEntry, overridden: true, revision: "c1" }],
  });
  mount();

  fireEvent.click(await screen.findByRole("button", { name: "Edit model" }));
  expect(screen.getByLabelText<HTMLInputElement>("Model ID").value).toBe(
    "glm-5.3-flash",
  );
  fireEvent.change(screen.getByLabelText("Display name"), {
    target: { value: "GLM Flash" },
  });
  fireEvent.change(screen.getByLabelText("Base URL"), {
    target: { value: "https://other.example.com/v1/chat/completions" },
  });
  fireEvent.blur(screen.getByLabelText("Base URL"));
  expect(screen.getByLabelText<HTMLInputElement>("Base URL").value).toBe(
    "https://other.example.com/v1",
  );

  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saveConfigModel).toHaveBeenCalledTimes(1));
  const [name, body] = rs.mocked(saveConfigModel).mock.calls[0]!;
  expect(name).toBe("glm-5.3-flash");
  expect(body).toMatchObject({
    config: {
      name: "glm-5.3-flash",
      enabled: true,
      display_name: "GLM Flash",
      model: "glm-5.3-flash",
      base_url: "https://other.example.com/v1",
    },
    expected_revision: "c1",
  });
  expect(body.config).not.toHaveProperty("api_key");
  expect(saveManagedModel).not.toHaveBeenCalled();
});

test("reset discards the stored edits of a config.yaml model", async () => {
  rs.mocked(loadManagedModels).mockResolvedValue({
    models: [{ ...configEntry, overridden: true, revision: "c1" }],
  });
  rs.mocked(resetConfigModel).mockResolvedValue({ ...configEntry });
  const confirm = rs.spyOn(window, "confirm").mockReturnValue(true);
  mount();

  fireEvent.click(await screen.findByRole("button", { name: "Edit model" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Reset to server configuration" }),
  );

  await waitFor(() =>
    expect(resetConfigModel).toHaveBeenCalledWith("glm-5.3-flash"),
  );
  expect(saveConfigModel).not.toHaveBeenCalled();
  confirm.mockRestore();
});

test("testing a config.yaml model probes the draft without saving", async () => {
  rs.mocked(loadManagedModels).mockResolvedValue({
    models: [{ ...configEntry, overridden: true, revision: "c1" }],
  });
  rs.mocked(testConfigModel).mockResolvedValue({
    ok: true,
    message: "success",
  });
  mount();

  fireEvent.click(await screen.findByRole("button", { name: "Edit model" }));
  fireEvent.change(screen.getByLabelText("Model ID"), {
    target: { value: "draft-model" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

  expect(await screen.findByText(enUS.settings.models.success)).toBeTruthy();
  expect(rs.mocked(testConfigModel).mock.calls[0]?.[0]).toBe("glm-5.3-flash");
  expect(rs.mocked(testConfigModel).mock.calls[0]?.[1]).toMatchObject({
    config: { model: "draft-model" },
    expected_revision: "c1",
  });
  expect(saveConfigModel).not.toHaveBeenCalled();
});
