import { describe, expect, test } from "@rstest/core";

import {
  buildTemplateDraft,
  skillTemplateChatHref,
  SKILL_TEMPLATE_QUERY_PARAM,
} from "@/core/skills/template-prompt";
import type { SkillTemplate } from "@/core/skills/type";

function template(overrides: Partial<SkillTemplate> = {}): SkillTemplate {
  return {
    id: "weekly-report",
    name: "周报整理",
    description: "整理周报",
    category: "效率",
    skill_name: "weekly-report",
    prompt: "用 skill-creator 创建技能。\n\n【补充：字段】",
    slot: "【补充：字段】",
    installed: false,
    ...overrides,
  };
}

describe("buildTemplateDraft", () => {
  test("selects the slot so typing replaces it", () => {
    const draft = buildTemplateDraft(template());
    const prompt = template().prompt;
    const start = prompt.indexOf("【补充：字段】");

    expect(draft).toEqual({
      text: prompt,
      selection: { start, end: start + "【补充：字段】".length },
    });
  });

  test("keeps the prompt when the slot is missing from it", () => {
    const draft = buildTemplateDraft(template({ slot: "【不存在】" }));

    expect(draft?.text).toContain("skill-creator");
    expect(draft?.selection).toBeUndefined();
  });

  test("returns null for a missing template or an empty prompt", () => {
    expect(buildTemplateDraft(null)).toBeNull();
    expect(buildTemplateDraft(undefined)).toBeNull();
    expect(buildTemplateDraft(template({ prompt: "" }))).toBeNull();
  });
});

describe("skillTemplateChatHref", () => {
  test("opens a new chat carrying the template id", () => {
    expect(skillTemplateChatHref("weekly-report")).toBe(
      `/workspace/chats/new?${SKILL_TEMPLATE_QUERY_PARAM}=weekly-report`,
    );
  });

  test("encodes ids that would otherwise change the query", () => {
    expect(skillTemplateChatHref("a&b=c")).toBe(
      `/workspace/chats/new?${SKILL_TEMPLATE_QUERY_PARAM}=a%26b%3Dc`,
    );
  });
});
