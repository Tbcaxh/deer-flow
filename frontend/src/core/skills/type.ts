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
