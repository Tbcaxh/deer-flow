import { fetch } from "@/core/api/fetcher";
import { getBackendBaseURL } from "@/core/config";

import { isErrorDetailRecord, readSkillErrorDetail } from "./error-detail";
import type {
  Skill,
  SkillLoadDiagnostic,
  SkillScanWarning,
  SkillSubmission,
  SkillTemplate,
} from "./type";

export type { SkillScanWarning };

// Keep this in lockstep with `_MAX_SKILL_ARCHIVE_UPLOAD_BYTES` in
// `backend/app/gateway/routers/skills.py`; nginx and Ingress allow 101 MiB so
// multipart framing fits around the same 100 MiB archive limit.
export const MAX_SKILL_ARCHIVE_UPLOAD_BYTES = 100 * 1024 * 1024;

export interface SkillSecurityFinding {
  rule_id: string;
  severity: string;
  file: string | null;
  line: number | null;
  message: string;
  remediation: string | null;
}

export class SkillRequestError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly skillName?: string;
  readonly findings: SkillSecurityFinding[];
  readonly scanWarnings: SkillScanWarning[];

  constructor(
    status: number,
    message: string,
    options: {
      code?: string;
      skillName?: string;
      findings?: SkillSecurityFinding[];
      scanWarnings?: SkillScanWarning[];
    } = {},
  ) {
    super(message);
    this.name = "SkillRequestError";
    this.status = status;
    this.code = options.code;
    this.skillName = options.skillName;
    this.findings = options.findings ?? [];
    this.scanWarnings = options.scanWarnings ?? [];
  }

  get isAdminRequired(): boolean {
    return this.status === 403;
  }

  /**
   * The reviewer flagged items for a human to judge, so the install waits for
   * confirmation. Not a rejection: resend with `acceptWarnings` once the
   * operator has read the list.
   */
  get needsWarningConsent(): boolean {
    return this.status === 409 && this.scanWarnings.length > 0;
  }
}

interface SkillErrorDetail {
  message: string;
  code?: string;
  skillName?: string;
  findings: SkillSecurityFinding[];
  scanWarnings: SkillScanWarning[];
}

function parseScanWarnings(value: unknown): SkillScanWarning[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((candidate) => {
    if (typeof candidate !== "object" || candidate === null) return [];
    const warning = candidate as Record<string, unknown>;
    if (typeof warning.location !== "string") return [];
    return [
      {
        location: warning.location,
        decision:
          typeof warning.decision === "string" ? warning.decision : "warn",
        reason: typeof warning.reason === "string" ? warning.reason : "",
        severity:
          typeof warning.severity === "string" ? warning.severity : "HIGH",
        rule_id: typeof warning.rule_id === "string" ? warning.rule_id : null,
      },
    ];
  });
}

function parseSecurityFindings(value: unknown): SkillSecurityFinding[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((candidate) => {
    if (typeof candidate !== "object" || candidate === null) return [];
    const finding = candidate as Record<string, unknown>;
    if (
      typeof finding.rule_id !== "string" ||
      typeof finding.severity !== "string" ||
      typeof finding.message !== "string"
    ) {
      return [];
    }
    return [
      {
        rule_id: finding.rule_id,
        severity: finding.severity,
        file: typeof finding.file === "string" ? finding.file : null,
        line: typeof finding.line === "number" ? finding.line : null,
        message: finding.message,
        remediation:
          typeof finding.remediation === "string" ? finding.remediation : null,
      },
    ];
  });
}

export function formatSkillSecurityFindings(
  findings: SkillSecurityFinding[],
): string {
  const lines = findings.slice(0, 3).map((finding) => {
    const location = finding.file
      ? `${finding.file}${finding.line === null ? "" : `:${finding.line}`}`
      : finding.line === null
        ? "archive"
        : `archive:${finding.line}`;
    return `${finding.severity} ${finding.rule_id} · ${location}: ${finding.message}${finding.remediation ? ` ${finding.remediation}` : ""}`;
  });
  const omittedCount = findings.length - lines.length;
  if (omittedCount > 0) {
    lines.push(`... and ${omittedCount} more`);
  }
  return lines.join("\n");
}

async function readErrorDetail(response: Response): Promise<SkillErrorDetail> {
  const detail = await readSkillErrorDetail(response);
  if (typeof detail === "string") {
    return { message: detail, findings: [], scanWarnings: [] };
  }
  if (isErrorDetailRecord(detail) && typeof detail.message === "string") {
    return {
      message: detail.message,
      code: typeof detail.code === "string" ? detail.code : undefined,
      skillName:
        typeof detail.skill_name === "string" ? detail.skill_name : undefined,
      findings: parseSecurityFindings(detail.findings),
      scanWarnings: parseScanWarnings(detail.warnings),
    };
  }
  return {
    message: `HTTP ${response.status}${response.statusText ? `: ${response.statusText}` : ""}`,
    findings: [],
    scanWarnings: [],
  };
}

export async function loadSkillDiagnostics(
  signal?: AbortSignal,
): Promise<SkillLoadDiagnostic[]> {
  const response = await fetch(
    `${getBackendBaseURL()}/api/skills/diagnostics/custom`,
    { signal, cache: "no-store" },
  );
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new SkillRequestError(response.status, detail.message, detail);
  }
  const data = (await response.json()) as {
    diagnostics: SkillLoadDiagnostic[];
  };
  return data.diagnostics;
}

export async function reloadSkills(): Promise<void> {
  const response = await fetch(`${getBackendBaseURL()}/api/skills/reload`, {
    method: "POST",
  });
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new SkillRequestError(response.status, detail.message, detail);
  }
}

export async function loadSkills() {
  const skills = await fetch(`${getBackendBaseURL()}/api/skills`);
  if (!skills.ok) {
    const detail = await readErrorDetail(skills);
    throw new SkillRequestError(skills.status, detail.message, detail);
  }
  const json = await skills.json();
  return json.skills as Skill[];
}

export async function enableSkill(skillName: string, enabled: boolean) {
  const response = await fetch(
    `${getBackendBaseURL()}/api/skills/${skillName}`,
    {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        enabled,
      }),
    },
  );
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new SkillRequestError(response.status, detail.message, detail);
  }
  return response.json();
}

export async function deleteSkill(skillName: string): Promise<void> {
  // Only the caller's own custom tree is reachable: the backend builds the
  // storage from the session identity, so passing a name is enough.
  const response = await fetch(
    `${getBackendBaseURL()}/api/skills/custom/${encodeURIComponent(skillName)}`,
    { method: "DELETE" },
  );
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new SkillRequestError(response.status, detail.message, detail);
  }
}

export interface PublishSkillResponse {
  success: boolean;
  skill_name: string;
  published_by: string | null;
  published_at: string | null;
  overwritten: boolean;
}

export async function publishSkill(
  skillName: string,
  options: { overwrite?: boolean } = {},
): Promise<PublishSkillResponse> {
  // Publishing snapshots the caller's own custom skill into the team set, so
  // only an administrator can call it and only their own copy is a source.
  const response = await fetch(
    `${getBackendBaseURL()}/api/skills/${encodeURIComponent(skillName)}/publish`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ overwrite: options.overwrite ?? false }),
    },
  );
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new SkillRequestError(response.status, detail.message, detail);
  }
  return response.json();
}

export async function unpublishSkill(skillName: string): Promise<void> {
  const response = await fetch(
    `${getBackendBaseURL()}/api/skills/${encodeURIComponent(skillName)}/publish`,
    { method: "DELETE" },
  );
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new SkillRequestError(response.status, detail.message, detail);
  }
}

/**
 * Ask for one of the caller's own custom skills to be shared with the team.
 * This changes nothing for any user until an administrator approves it, and an
 * administrator's own submission is approved immediately by the backend.
 */
export async function submitSkillForReview(
  skillName: string,
  note?: string,
): Promise<SkillSubmission> {
  const trimmedNote = note?.trim() ?? "";
  const response = await fetch(
    `${getBackendBaseURL()}/api/skills/${encodeURIComponent(skillName)}/submissions`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // An empty note means "no message", not an empty string the reviewer has
      // to interpret.
      body: JSON.stringify({
        note: trimmedNote.length > 0 ? trimmedNote : null,
      }),
    },
  );
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new SkillRequestError(response.status, detail.message, detail);
  }
  return response.json();
}

export async function loadSkillSubmissions(
  signal?: AbortSignal,
): Promise<SkillSubmission[]> {
  // An administrator receives the whole queue; everyone else receives only
  // their own requests.
  const response = await fetch(
    `${getBackendBaseURL()}/api/skills/submissions`,
    {
      signal,
      cache: "no-store",
    },
  );
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new SkillRequestError(response.status, detail.message, detail);
  }
  const data = (await response.json()) as { submissions: SkillSubmission[] };
  return data.submissions ?? [];
}

export async function approveSkillSubmission(
  submissionId: string,
  options: { overwrite?: boolean; note?: string } = {},
): Promise<SkillSubmission> {
  const response = await fetch(
    `${getBackendBaseURL()}/api/skills/submissions/${encodeURIComponent(submissionId)}/approve`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        overwrite: options.overwrite ?? false,
        note: options.note ?? null,
      }),
    },
  );
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new SkillRequestError(response.status, detail.message, detail);
  }
  return response.json();
}

export async function rejectSkillSubmission(
  submissionId: string,
  reason: string,
): Promise<SkillSubmission> {
  const response = await fetch(
    `${getBackendBaseURL()}/api/skills/submissions/${encodeURIComponent(submissionId)}/reject`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    },
  );
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new SkillRequestError(response.status, detail.message, detail);
  }
  return response.json();
}

export async function withdrawSkillSubmission(
  submissionId: string,
): Promise<void> {
  // Withdrawing a pending request and dismissing a rejection are the same
  // call: the entry is the caller's, and the snapshot goes with it.
  const response = await fetch(
    `${getBackendBaseURL()}/api/skills/submissions/${encodeURIComponent(submissionId)}`,
    { method: "DELETE" },
  );
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new SkillRequestError(response.status, detail.message, detail);
  }
}

export interface InstallSkillRequest {
  thread_id: string;
  path: string;
  accept_warnings?: boolean;
}
export interface InstallSkillResponse {
  success: boolean;
  skill_name: string;
  message: string;
  scan_warnings?: SkillScanWarning[];
}

export async function installSkill(
  request: InstallSkillRequest,
): Promise<InstallSkillResponse> {
  const response = await fetch(`${getBackendBaseURL()}/api/skills/install`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(request),
  });

  if (!response.ok) {
    const detail = await readErrorDetail(response);
    // Surface authorization failures so callers can show an admin-only hint
    // instead of a generic failure.
    if (response.status === 403 || detail.scanWarnings.length > 0) {
      throw new SkillRequestError(response.status, detail.message, detail);
    }
    // Other HTTP errors keep the existing soft-failure contract.
    return {
      success: false,
      skill_name: "",
      message: detail.message,
    };
  }

  return response.json();
}

export async function uploadSkillArchive(
  archive: File,
  options: { acceptWarnings?: boolean } = {},
): Promise<InstallSkillResponse> {
  const formData = new FormData();
  formData.append("archive", archive);

  // A query flag, not a form field: the bounded multipart parser accepts exactly
  // one file part and no fields, so a second part would fail as a malformed body.
  const query = options.acceptWarnings ? "?accept_warnings=true" : "";
  const response = await fetch(
    `${getBackendBaseURL()}/api/skills/install/upload${query}`,
    {
      method: "POST",
      body: formData,
    },
  );

  if (!response.ok) {
    const detail = await readErrorDetail(response);
    if (
      response.status === 403 ||
      response.status === 413 ||
      detail.code === "skill_review_unavailable" ||
      detail.findings.length > 0 ||
      detail.scanWarnings.length > 0
    ) {
      throw new SkillRequestError(response.status, detail.message, detail);
    }
    return {
      success: false,
      skill_name: "",
      message: detail.message,
    };
  }

  return response.json();
}

/**
 * Load the built-in community templates with their installed state.
 *
 * The catalog is product content served by the Gateway, so it stays in one
 * place: a template's prompt text and the skill name used for the "already
 * added" match cannot drift between builds.
 */
export async function loadSkillTemplates(): Promise<SkillTemplate[]> {
  const response = await fetch(
    `${getBackendBaseURL()}/api/skills/community/templates`,
  );
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new SkillRequestError(response.status, detail.message, detail);
  }
  const json = (await response.json()) as { templates?: SkillTemplate[] };
  return json.templates ?? [];
}
