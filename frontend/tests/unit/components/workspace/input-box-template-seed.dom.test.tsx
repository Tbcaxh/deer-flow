import { afterEach, beforeEach, describe, expect, it, rs } from "@rstest/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import { PromptInputProvider } from "@/components/ai-elements/prompt-input";
import { InputBox } from "@/components/workspace/input-box";
import { ThreadContext } from "@/components/workspace/messages/context";
import { AuthProvider } from "@/core/auth/AuthProvider";
import { DEFAULT_LOCALE } from "@/core/i18n";
import { I18nProvider } from "@/core/i18n/context";
import type { TemplateDraft } from "@/core/skills/template-prompt";

rs.mock("next/navigation", () => ({
  useRouter: () => ({ push: rs.fn(), replace: rs.fn(), refresh: rs.fn() }),
  usePathname: () => "/workspace",
  useSearchParams: () => new URLSearchParams(),
}));

rs.mock("@/core/models/hooks", () => ({
  useModels: () => ({
    models: [],
    tokenUsageEnabled: false,
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: rs.fn(),
  }),
}));

rs.mock("@/core/skills/hooks", () => ({
  useSkills: () => ({ skills: [], isLoading: false, error: null }),
}));

const prompt = "用 skill-creator 帮我创建一个周报技能。\n【补充：你们周报的固定字段】";
const draft: TemplateDraft = {
  text: prompt,
  selection: {
    start: prompt.indexOf("【补充"),
    end: prompt.length,
  },
};

function composer(
  initialPrompt?: TemplateDraft | null,
  onInitialPromptApplied?: () => void,
) {
  return (
    <I18nProvider initialLocale={DEFAULT_LOCALE}>
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: {
              queries: { retry: false },
              mutations: { retry: false },
            },
          })
        }
      >
        <AuthProvider
          initialUser={{
            id: "user-1",
            email: "user@example.test",
            system_role: "user",
            needs_setup: false,
            oauth_provider: null,
          }}
        >
          <ThreadContext.Provider
            value={{ thread: { messages: [] } as never, isMock: true }}
          >
            <PromptInputProvider>
              <InputBox
                threadId="new"
                initialPrompt={initialPrompt ?? null}
                onInitialPromptApplied={onInitialPromptApplied}
                context={{ mode: "flash" } as never}
              />
            </PromptInputProvider>
          </ThreadContext.Provider>
        </AuthProvider>
      </QueryClientProvider>
    </I18nProvider>
  );
}

beforeEach(() => {
  rs.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({}),
  );
});

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  rs.restoreAllMocks();
});

describe("InputBox community template seed", () => {
  it("fills a template that resolves after the composer already hydrated", async () => {
    // The catalog is fetched, so the first render has no prompt: the composer
    // hydrates an empty new-chat draft before the template exists.
    const view = render(composer(null));
    await waitFor(() => {
      expect(screen.getByRole("textbox").textContent).toBe("");
    });

    view.rerender(composer(draft));

    await waitFor(() => {
      expect(screen.getByRole("textbox").textContent).toBe(prompt);
    });
  });

  it("does not re-seed a composer the user has since cleared", async () => {
    const view = render(composer(draft));
    await waitFor(() => {
      expect(screen.getByRole("textbox").textContent).toBe(prompt);
    });

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });
    // A new object with identical text stands for a refetch of the catalog; the
    // seed is keyed on text, so the already-applied prompt is not written again.
    view.rerender(composer({ ...draft }));
    await waitFor(() => {
      expect(screen.getByRole("textbox")).toHaveProperty("value", "");
    });
  });

  it("replaces a previous template's saved draft when a new template arrives", async () => {
    const first = render(composer(draft));
    await waitFor(() => {
      expect(screen.getByRole("textbox")).toHaveProperty("value", prompt);
    });
    first.unmount();

    const nextPrompt = "用 skill-creator 帮我创建一个会议纪要技能。";
    const second = render(composer(null));
    await waitFor(() => {
      expect(screen.getByRole("textbox")).toHaveProperty("value", prompt);
    });
    const onApplied = rs.fn();
    second.rerender(composer({ text: nextPrompt }, onApplied));

    await waitFor(() => {
      expect(screen.getByRole("textbox")).toHaveProperty("value", nextPrompt);
      expect(onApplied).toHaveBeenCalledTimes(1);
    });
    second.unmount();

    render(composer(null));
    await waitFor(() => {
      expect(screen.getByRole("textbox")).toHaveProperty("value", nextPrompt);
    });
  });
});
