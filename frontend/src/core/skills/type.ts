export type SkillOrigin = "builtin" | "managed";

export interface Skill {
  name: string;
  description: string;
  category: string;
  license: string;
  enabled: boolean;
  editable: boolean;
  // Public skills only: "builtin" for the set the release ships, "managed" for
  // one an administrator published to the team. Null/absent otherwise.
  origin?: SkillOrigin | null;
  published_by?: string | null;
  published_at?: string | null;
  // Whether a team-shared package with this name exists. Reported independently
  // of name shadowing, so a publisher can see the state of their own copy.
  published?: boolean;
  // Executable files the security reviewer flagged and a human accepted at
  // install time. Present only on the caller's own custom skills.
  scan_warnings?: SkillScanWarning[];
}

/**
 * One finding the reviewer flagged for the user to judge.
 *
 * Covers model ``warn``/``block`` verdicts and deterministic SkillScan critical
 * rules; a warning is a consent step, not a rejection: the skill installs only
 * after a human reads the list, and the card keeps showing that they did.
 */
export interface SkillScanWarning {
  location: string;
  decision: string;
  reason: string;
  /** Finding severity, e.g. ``CRITICAL`` for a block or a critical static rule. */
  severity?: string;
  /** SkillScan rule id when a deterministic rule produced the warning. */
  rule_id?: string | null;
}

export interface SkillLoadDiagnostic {
  package: string;
  path: "SKILL.md";
  code: "invalid_frontmatter";
  hint?: "quote_colon_value" | null;
  line?: number | null;
  column?: number | null;
}

export type SkillSubmissionStatus = "pending" | "approved" | "rejected";

export interface SkillSubmissionFinding {
  rule_id: string;
  severity: string;
  path: string | null;
  line: number | null;
  message: string;
  remediation: string | null;
}

export interface SkillSubmissionReview {
  blockers: number;
  errors: number;
  warnings: number;
  infos: number;
  findings: SkillSubmissionFinding[];
  truncated: boolean;
}

/**
 * A request to share one of the caller's own custom skills with the whole
 * team. Only approval publishes anything; `review` is null until the stored
 * snapshot has been scanned, and such an entry cannot be approved.
 */
export interface SkillSubmission {
  id: string;
  skill_name: string;
  status: SkillSubmissionStatus;
  submitted_by: string;
  submitted_at: string;
  note: string | null;
  review: SkillSubmissionReview | null;
  decided_at: string | null;
  decided_by: string | null;
  reason: string | null;
}

/**
 * One card in Capability Center > Skills > Community.
 *
 * A template is a prompt, not a package: adding it opens a new chat with
 * `prompt` prefilled so the agent can build the skill through skill-creator.
 * `slot` is a substring of `prompt` the composer selects, marking the part the
 * user is expected to edit.
 */
export interface SkillTemplate {
  id: string;
  name: string;
  description: string;
  category: string;
  skill_name: string;
  prompt: string;
  slot: string;
  installed: boolean;
}
