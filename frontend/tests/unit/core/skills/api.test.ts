import { beforeEach, describe, expect, rs, test } from "@rstest/core";

rs.mock("@/core/api/fetcher", () => ({
  fetch: rs.fn(),
}));

rs.mock("@/core/config", () => ({
  getBackendBaseURL: () => "/backend",
}));

import { fetch as fetcher } from "@/core/api/fetcher";
import {
  formatSkillSecurityFindings,
  SkillRequestError,
  approveSkillSubmission,
  deleteSkill,
  enableSkill,
  loadSkills,
  loadSkillSubmissions,
  publishSkill,
  rejectSkillSubmission,
  submitSkillForReview,
  unpublishSkill,
  uploadSkillArchive,
  withdrawSkillSubmission,
} from "@/core/skills/api";

const mockedFetch = rs.mocked(fetcher);

function jsonResponse(
  status: number,
  body: unknown,
  statusText = status >= 400 ? "Error" : "OK",
): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  mockedFetch.mockReset();
});

describe("skills api", () => {
  test("retains a typed HTTP failure when the response body is JSON null", async () => {
    mockedFetch.mockResolvedValueOnce(jsonResponse(403, null));
    await expect(enableSkill("demo", true)).rejects.toMatchObject({
      name: "SkillRequestError",
      status: 403,
      message: "HTTP 403: Error",
    });
  });

  test("keeps upload soft failures when the response body is JSON null", async () => {
    mockedFetch.mockResolvedValueOnce(jsonResponse(500, null));
    await expect(
      uploadSkillArchive(new File(["archive"], "demo.skill")),
    ).resolves.toEqual({
      success: false,
      skill_name: "",
      message: "HTTP 500: Error",
    });
  });

  test("deletes a custom skill by its encoded name", async () => {
    mockedFetch.mockResolvedValueOnce(new Response(null, { status: 200 }));

    await expect(deleteSkill("zh en translator")).resolves.toBeUndefined();
    expect(mockedFetch).toHaveBeenCalledWith(
      "/backend/api/skills/custom/zh%20en%20translator",
      { method: "DELETE" },
    );
  });

  test("surfaces a delete failure with its HTTP status", async () => {
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(404, { detail: "Custom skill 'gone' not found." }),
    );

    await expect(deleteSkill("gone")).rejects.toMatchObject({
      name: "SkillRequestError",
      status: 404,
    });
  });

  test("publishes a custom skill with the overwrite flag", async () => {
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(200, {
        success: true,
        skill_name: "team helper",
        published_by: "admin",
        published_at: "2026-12-11T00:00:00+00:00",
        overwritten: true,
      }),
    );

    await expect(
      publishSkill("team helper", { overwrite: true }),
    ).resolves.toMatchObject({ success: true, overwritten: true });
    expect(mockedFetch).toHaveBeenCalledWith(
      "/backend/api/skills/team%20helper/publish",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overwrite: true }),
      },
    );
  });

  test("defaults to a first publication without overwrite", async () => {
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(200, {
        success: true,
        skill_name: "demo",
        published_by: "admin",
        published_at: null,
        overwritten: false,
      }),
    );

    await publishSkill("demo");

    expect(mockedFetch).toHaveBeenCalledWith(
      "/backend/api/skills/demo/publish",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overwrite: false }),
      },
    );
  });

  test("surfaces the 409 that asks for a republish", async () => {
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(409, { detail: "Skill 'demo' is already published" }),
    );

    await expect(publishSkill("demo")).rejects.toMatchObject({
      name: "SkillRequestError",
      status: 409,
    });
  });

  test("unpublishes by encoded name", async () => {
    mockedFetch.mockResolvedValueOnce(new Response(null, { status: 200 }));

    await expect(unpublishSkill("team helper")).resolves.toBeUndefined();
    expect(mockedFetch).toHaveBeenCalledWith(
      "/backend/api/skills/team%20helper/publish",
      { method: "DELETE" },
    );
  });

  test("uploads a local .skill archive as multipart form data", async () => {
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(200, {
        success: true,
        skill_name: "demo",
        message: "Installed demo",
      }),
    );
    const archive = new File(["archive"], "demo.skill", {
      type: "application/octet-stream",
    });

    await expect(uploadSkillArchive(archive)).resolves.toEqual({
      success: true,
      skill_name: "demo",
      message: "Installed demo",
    });

    expect(mockedFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockedFetch.mock.calls[0]!;
    expect(url).toBe("/backend/api/skills/install/upload");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toBeUndefined();
    expect(init?.body).toBeInstanceOf(FormData);
    expect((init?.body as FormData).get("archive")).toBe(archive);
  });

  test("preserves the admin-required error contract", async () => {
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(403, { detail: "Admin privileges required" }),
    );

    await expect(
      uploadSkillArchive(new File(["archive"], "demo.skill")),
    ).rejects.toEqual(
      expect.objectContaining({
        name: "SkillRequestError",
        status: 403,
      }),
    );
  });

  test("preserves structured security findings for the upload UI", async () => {
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(400, {
        detail: {
          message: "Static security scan blocked skill 'demo'",
          skill_name: "demo",
          findings: [
            {
              rule_id: "python-shell-exec",
              severity: "HIGH",
              file: "scripts/run.py",
              line: 7,
              message: "Python invokes a shell command.",
              remediation: "Remove the shell call.",
            },
          ],
        },
      }),
    );

    const error = await uploadSkillArchive(
      new File(["archive"], "demo.skill"),
    ).catch((caught: unknown) => caught);

    expect(error).toEqual(
      expect.objectContaining({
        name: "SkillRequestError",
        status: 400,
        skillName: "demo",
        findings: [
          expect.objectContaining({
            rule_id: "python-shell-exec",
            file: "scripts/run.py",
            line: 7,
          }),
        ],
      }),
    );
    if (!(error instanceof SkillRequestError)) {
      throw new Error("expected a SkillRequestError");
    }
    expect(formatSkillSecurityFindings(error.findings)).toBe(
      "HIGH python-shell-exec · scripts/run.py:7: Python invokes a shell command. Remove the shell call.",
    );
  });

  test("turns an unstructured proxy 413 into a typed request error", async () => {
    mockedFetch.mockResolvedValueOnce(
      new Response("", { status: 413, statusText: "" }),
    );

    await expect(
      uploadSkillArchive(new File(["archive"], "demo.skill")),
    ).rejects.toEqual(
      expect.objectContaining({
        name: "SkillRequestError",
        status: 413,
        message: "HTTP 413",
      }),
    );
  });

  test("limits formatted findings and reports how many remain", () => {
    const findings = Array.from({ length: 5 }, (_, index) => ({
      rule_id: `rule-${index + 1}`,
      severity: "HIGH",
      file: `scripts/run-${index + 1}.py`,
      line: index + 1,
      message: `Finding ${index + 1}.`,
      remediation: null,
    }));

    expect(formatSkillSecurityFindings(findings).split("\n")).toEqual([
      "HIGH rule-1 · scripts/run-1.py:1: Finding 1.",
      "HIGH rule-2 · scripts/run-2.py:2: Finding 2.",
      "HIGH rule-3 · scripts/run-3.py:3: Finding 3.",
      "... and 2 more",
    ]);
  });
  test("loads skills from the gateway", async () => {
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(200, {
        skills: [
          {
            name: "data-analysis",
            description: "Analyze data",
            category: "public",
            license: "MIT",
            enabled: true,
          },
        ],
      }),
    );

    await expect(loadSkills()).resolves.toEqual([
      {
        name: "data-analysis",
        description: "Analyze data",
        category: "public",
        license: "MIT",
        enabled: true,
      },
    ]);
    expect(mockedFetch).toHaveBeenCalledWith("/backend/api/skills");
  });

  test("throws backend detail when loading skills fails", async () => {
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(403, { detail: "Skills are disabled for this user" }),
    );

    await expect(loadSkills()).rejects.toThrow(
      "Skills are disabled for this user",
    );
  });

  test("falls back to HTTP status when loading skills fails without detail", async () => {
    mockedFetch.mockResolvedValueOnce(jsonResponse(503, {}, ""));

    await expect(loadSkills()).rejects.toThrow("HTTP 503");
  });

  test("updates a skill enabled flag", async () => {
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(200, { success: true, skill_name: "data-analysis" }),
    );

    await expect(enableSkill("data-analysis", false)).resolves.toMatchObject({
      success: true,
      skill_name: "data-analysis",
    });
    expect(mockedFetch).toHaveBeenCalledWith(
      "/backend/api/skills/data-analysis",
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          enabled: false,
        }),
      },
    );
  });

  test("throws backend detail when updating a skill fails", async () => {
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(403, { detail: "Skill toggle denied" }),
    );

    await expect(enableSkill("foo", false)).rejects.toThrow(
      "Skill toggle denied",
    );
  });

  test("falls back to HTTP status when updating a skill fails without detail", async () => {
    mockedFetch.mockResolvedValueOnce(jsonResponse(409, {}, ""));

    await expect(enableSkill("foo", false)).rejects.toThrow("HTTP 409");
  });
});

describe("skill submissions", () => {
  const submission = {
    id: "a".repeat(32),
    skill_name: "team-helper",
    status: "pending",
    submitted_by: "user-1",
    submitted_at: "2026-12-11T02:00:00+00:00",
    note: null,
    review: {
      blockers: 0,
      errors: 1,
      warnings: 2,
      infos: 0,
      findings: [],
      truncated: false,
    },
    decided_at: null,
    decided_by: null,
    reason: null,
  };

  test("submits a custom skill for review and posts the trimmed note", async () => {
    mockedFetch.mockResolvedValueOnce(jsonResponse(202, submission));

    await expect(
      submitSkillForReview("team helper", "  for everyone  "),
    ).resolves.toMatchObject({ id: submission.id, status: "pending" });
    expect(mockedFetch).toHaveBeenCalledWith(
      "/backend/api/skills/team%20helper/submissions",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: "for everyone" }),
      },
    );
  });

  test("sends a null note when the note is blank", async () => {
    mockedFetch.mockResolvedValueOnce(jsonResponse(202, submission));

    await submitSkillForReview("team-helper", "   ");

    const [, init] = mockedFetch.mock.calls[0]!;
    const body = init?.body;
    expect(typeof body).toBe("string");
    expect(JSON.parse(body as string)).toEqual({ note: null });
  });

  test("surfaces the 429 that refuses one more pending submission", async () => {
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(429, { detail: "At most 5 pending submissions" }),
    );

    await expect(submitSkillForReview("team-helper")).rejects.toMatchObject({
      name: "SkillRequestError",
      status: 429,
    });
  });

  test("loads the queue the caller may see", async () => {
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(200, { submissions: [submission] }),
    );

    await expect(loadSkillSubmissions()).resolves.toEqual([submission]);
    expect(mockedFetch).toHaveBeenCalledWith(
      "/backend/api/skills/submissions",
      { signal: undefined, cache: "no-store" },
    );
  });

  test("approves with an explicit overwrite flag", async () => {
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(200, { ...submission, status: "approved" }),
    );

    await expect(
      approveSkillSubmission(submission.id, { overwrite: true }),
    ).resolves.toMatchObject({ status: "approved" });
    expect(mockedFetch).toHaveBeenCalledWith(
      `/backend/api/skills/submissions/${submission.id}/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overwrite: true, note: null }),
      },
    );
  });

  test("surfaces the 409 raised when the snapshot changed after review", async () => {
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(409, {
        detail: "The submitted snapshot changed after it was reviewed.",
      }),
    );

    await expect(approveSkillSubmission(submission.id)).rejects.toMatchObject({
      name: "SkillRequestError",
      status: 409,
    });
  });

  test("rejects with a reason", async () => {
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(200, { ...submission, status: "rejected" }),
    );

    await rejectSkillSubmission(submission.id, "Too specific");

    expect(mockedFetch).toHaveBeenCalledWith(
      `/backend/api/skills/submissions/${submission.id}/reject`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Too specific" }),
      },
    );
  });

  test("withdraws by id", async () => {
    mockedFetch.mockResolvedValueOnce(new Response(null, { status: 200 }));

    await expect(
      withdrawSkillSubmission(submission.id),
    ).resolves.toBeUndefined();
    expect(mockedFetch).toHaveBeenCalledWith(
      `/backend/api/skills/submissions/${submission.id}`,
      { method: "DELETE" },
    );
  });
});
