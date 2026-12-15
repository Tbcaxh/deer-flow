import { afterEach, beforeEach, describe, expect, it, rs } from "@rstest/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const galleryMock = rs.hoisted(() => ({
  templates: [] as unknown[],
  loading: false,
  error: false,
  push: rs.fn(),
  upload: rs.fn(),
  viewInstalled: rs.fn(),
}));

rs.mock("next/navigation", () => ({
  useRouter: () => ({ push: galleryMock.push }),
}));
rs.mock("@/core/skills/hooks", () => ({
  useSkillTemplates: () => ({
    templates: galleryMock.templates,
    isLoading: galleryMock.loading,
    error: galleryMock.error ? new Error("offline") : null,
  }),
}));
rs.mock("@/core/i18n/hooks", () => ({
  useI18n: () => ({ locale: "en-US", t: enUS }),
}));

import { SkillTemplateGallery } from "@/components/workspace/capabilities/skill-template-gallery";
import { enUS } from "@/core/i18n/locales/en-US";

const copy = enUS.capabilities;

function template(overrides: Record<string, unknown> = {}) {
  return {
    id: "weekly-report",
    name: "Weekly report",
    description: "Turn scattered notes into a weekly report.",
    category: "Efficiency",
    skill_name: "weekly-report",
    prompt: "Build it with skill-creator.\n\n【fill this in】",
    slot: "【fill this in】",
    installed: false,
    ...overrides,
  };
}

function renderGallery() {
  return render(
    <SkillTemplateGallery
      uploadDisabled={false}
      onUpload={galleryMock.upload}
      onViewInstalled={galleryMock.viewInstalled}
    />,
  );
}

beforeEach(() => {
  galleryMock.templates = [];
  galleryMock.loading = false;
  galleryMock.error = false;
  galleryMock.push.mockClear();
  galleryMock.upload.mockClear();
  galleryMock.viewInstalled.mockClear();
});

afterEach(() => cleanup());

describe("SkillTemplateGallery", () => {
  it("opens a new chat carrying the template id", () => {
    galleryMock.templates = [template()];
    renderGallery();

    fireEvent.click(screen.getByRole("button", { name: copy.templateAdd }));

    expect(galleryMock.push).toHaveBeenCalledWith(
      "/workspace/chats/new?template=weekly-report",
    );
  });

  it("sends an installed template to the caller's own skills instead", () => {
    galleryMock.templates = [template({ installed: true })];
    renderGallery();

    expect(screen.getByText(copy.templateAddedBadge)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: copy.templateView }));

    expect(galleryMock.viewInstalled).toHaveBeenCalledTimes(1);
    expect(galleryMock.push).not.toHaveBeenCalled();
  });

  it("keeps the package import reachable when templates fail to load", () => {
    galleryMock.error = true;
    renderGallery();

    expect(screen.getByText(copy.templatesFailed)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: enUS.settings.skills.installFromFile }));

    expect(galleryMock.upload).toHaveBeenCalledTimes(1);
  });

  it("shows every template the catalog returns", () => {
    galleryMock.templates = [
      template(),
      template({ id: "meeting-notes", name: "Meeting notes", skill_name: "meeting-notes" }),
    ];
    renderGallery();

    expect(screen.getByText("Weekly report")).toBeTruthy();
    expect(screen.getByText("Meeting notes")).toBeTruthy();
  });
});
