import type { SkillTemplate } from "./type";

/** Chat URL query that carries the chosen template into a new conversation. */
export const SKILL_TEMPLATE_QUERY_PARAM = "template";

/** Where a template card sends the user: a fresh chat, not an existing thread. */
export const SKILL_TEMPLATE_CHAT_PATH = "/workspace/chats/new";

export type TemplateDraft = {
  text: string;
  /** Substring of `text` to select so typing replaces the template's blank. */
  selection?: { start: number; end: number };
};

/**
 * Href that opens a new chat carrying `templateId`.
 *
 * The id travels in the URL rather than in the composer draft store because a
 * new thread's id is optimistic: it is replaced by the server id after the
 * first send, and a draft keyed on the old id would be dropped before the
 * composer ever reads it.
 */
export function skillTemplateChatHref(templateId: string): string {
  return `${SKILL_TEMPLATE_CHAT_PATH}?${SKILL_TEMPLATE_QUERY_PARAM}=${encodeURIComponent(templateId)}`;
}

/**
 * Turn a template into the composer's initial text and the range to select.
 *
 * Returns `null` for an unknown or empty template so the caller opens a blank
 * composer instead of an empty draft that reads like a bug. A missing slot
 * still yields the text: the prompt is useful even when the server ships no
 * blank for the user to fill.
 */
export function buildTemplateDraft(
  template: SkillTemplate | null | undefined,
): TemplateDraft | null {
  if (!template?.prompt) {
    return null;
  }
  const text = template.prompt;
  const start = template.slot ? text.indexOf(template.slot) : -1;
  if (start < 0) {
    return { text };
  }
  return {
    text,
    selection: { start, end: start + template.slot.length },
  };
}
