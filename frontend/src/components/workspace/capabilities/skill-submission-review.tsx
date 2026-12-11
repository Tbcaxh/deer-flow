"use client";

import { CheckIcon, InboxIcon, LoaderIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/core/i18n/hooks";
import { SkillRequestError } from "@/core/skills/api";
import {
  useApproveSkillSubmission,
  useRejectSkillSubmission,
  useSkillSubmissions,
} from "@/core/skills/hooks";
import type { SkillSubmission } from "@/core/skills/type";

// Reviewers read the scan first: blockers are a hard stop on the server, and
// warnings are the part that needs a human judgement.
function ScanSummary({ submission }: { submission: SkillSubmission }) {
  const { t } = useI18n();
  const review = submission.review;
  if (review === null) {
    return (
      <span className="text-muted-foreground text-xs">
        {t.settings.skills.reviewNotScanned}
      </span>
    );
  }
  const parts: string[] = [];
  if (review.blockers > 0) {
    parts.push(
      t.settings.skills.reviewScanBlockers.replace(
        "{count}",
        String(review.blockers),
      ),
    );
  }
  if (review.errors > 0) {
    parts.push(
      t.settings.skills.reviewScanErrors.replace(
        "{count}",
        String(review.errors),
      ),
    );
  }
  if (review.warnings > 0) {
    parts.push(
      t.settings.skills.reviewScanWarnings.replace(
        "{count}",
        String(review.warnings),
      ),
    );
  }
  if (parts.length === 0) {
    parts.push(t.settings.skills.reviewScanClean);
  }
  return (
    <span
      className={
        review.blockers > 0
          ? "text-destructive text-xs"
          : "text-muted-foreground text-xs"
      }
    >
      {parts.join(" · ")}
    </span>
  );
}

function SubmissionCard({
  submission,
  onApprove,
  onReject,
}: {
  submission: SkillSubmission;
  onApprove: () => void;
  onReject: () => void;
}) {
  const { t, locale } = useI18n();
  const findings = submission.review?.findings ?? [];
  return (
    <article className="flex flex-col gap-3 rounded-2xl border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate font-mono text-sm font-semibold">
            {submission.skill_name}
          </h3>
          <p className="text-muted-foreground mt-1 text-xs">
            {t.settings.skills.reviewSubmittedBy} {submission.submitted_by} ·{" "}
            {new Date(submission.submitted_at).toLocaleString(locale)}
          </p>
        </div>
        <ScanSummary submission={submission} />
      </div>
      {submission.note && (
        <p className="text-muted-foreground text-sm whitespace-pre-wrap">
          {t.settings.skills.reviewNote}: {submission.note}
        </p>
      )}
      {findings.length > 0 && (
        <ul className="flex flex-col gap-1 text-xs">
          {findings.slice(0, 3).map((finding, index) => (
            <li
              key={`${finding.rule_id}-${index}`}
              className="text-muted-foreground"
            >
              <span className="font-mono">{finding.severity}</span>{" "}
              {finding.rule_id}
              {finding.path ? ` · ${finding.path}` : ""}
              {finding.line === null ? "" : `:${finding.line}`} —{" "}
              {finding.message}
            </li>
          ))}
          {findings.length > 3 && (
            <li className="text-muted-foreground">… {findings.length - 3}</li>
          )}
        </ul>
      )}
      <div className="flex justify-end gap-2 border-t pt-3">
        <Button size="sm" variant="outline" onClick={onReject}>
          <XIcon className="size-4" />
          {t.settings.skills.rejectSubmission}
        </Button>
        <Button size="sm" onClick={onApprove}>
          <CheckIcon className="size-4" />
          {t.settings.skills.approveSubmission}
        </Button>
      </div>
    </article>
  );
}

export function SkillSubmissionReview() {
  const { t } = useI18n();
  const { submissions, isLoading, error } = useSkillSubmissions();
  const { mutate: approve, isPending: isApproving } =
    useApproveSkillSubmission();
  const { mutate: reject, isPending: isRejecting } = useRejectSkillSubmission();
  const [approvingSubmission, setApprovingSubmission] =
    useState<SkillSubmission | null>(null);
  const [rejectingSubmission, setRejectingSubmission] =
    useState<SkillSubmission | null>(null);
  const [overwrite, setOverwrite] = useState(false);
  const [reason, setReason] = useState("");

  const pending = submissions.filter((item) => item.status === "pending");

  const handleApprove = () => {
    if (approvingSubmission === null) return;
    const name = approvingSubmission.skill_name;
    approve(
      { id: approvingSubmission.id, overwrite },
      {
        onSuccess: () => {
          setApprovingSubmission(null);
          toast.success(
            t.settings.skills.approveSuccess.replace("{name}", name),
          );
        },
        onError: (mutationError) => {
          setApprovingSubmission(null);
          toast.error(
            mutationError instanceof SkillRequestError &&
              mutationError.status === 409
              ? mutationError.message
              : mutationError instanceof Error
                ? mutationError.message
                : t.settings.skills.approveFailed,
          );
        },
      },
    );
  };

  const handleReject = () => {
    if (rejectingSubmission === null) return;
    const name = rejectingSubmission.skill_name;
    reject(
      { id: rejectingSubmission.id, reason: reason.trim() },
      {
        onSuccess: () => {
          setRejectingSubmission(null);
          setReason("");
          toast.success(
            t.settings.skills.rejectSuccess.replace("{name}", name),
          );
        },
        onError: (mutationError) => {
          toast.error(
            mutationError instanceof Error
              ? mutationError.message
              : t.settings.skills.rejectFailed,
          );
        },
      },
    );
  };

  if (isLoading) {
    return (
      <div className="text-muted-foreground text-sm">{t.common.loading}</div>
    );
  }
  if (error) {
    return (
      <div className="text-sm">
        {t.common.error} {error.message}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-base font-semibold">
          {t.settings.skills.reviewTitle}
        </h2>
        <p className="text-muted-foreground mt-1.5 text-sm">
          {t.settings.skills.reviewHint}
        </p>
      </div>
      {pending.length === 0 ? (
        <Empty className="rounded-2xl border border-dashed py-16">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <InboxIcon />
            </EmptyMedia>
            <EmptyTitle>{t.settings.skills.reviewEmpty}</EmptyTitle>
            <EmptyDescription>
              {t.settings.skills.reviewEmptyDescription}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="flex flex-col gap-3">
          {pending.map((submission) => (
            <SubmissionCard
              key={submission.id}
              submission={submission}
              onApprove={() => {
                setOverwrite(false);
                setApprovingSubmission(submission);
              }}
              onReject={() => {
                setReason("");
                setRejectingSubmission(submission);
              }}
            />
          ))}
        </div>
      )}
      <Dialog
        open={approvingSubmission !== null}
        onOpenChange={(open) => !open && setApprovingSubmission(null)}
      >
        <DialogContent className="sm:max-w-md">
          {approvingSubmission && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {t.settings.skills.approveSubmissionTitle.replace(
                    "{name}",
                    approvingSubmission.skill_name,
                  )}
                </DialogTitle>
                <DialogDescription>
                  {t.settings.skills.approveSubmissionDescription}
                </DialogDescription>
              </DialogHeader>
              <label className="flex items-start justify-between gap-3 rounded-lg border p-3 text-sm">
                <span>{t.settings.skills.approveOverwrite}</span>
                <Switch
                  aria-label={t.settings.skills.approveOverwrite}
                  checked={overwrite}
                  onCheckedChange={setOverwrite}
                />
              </label>
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={isApproving}
                  onClick={() => setApprovingSubmission(null)}
                >
                  {t.common.cancel}
                </Button>
                <Button disabled={isApproving} onClick={handleApprove}>
                  {isApproving ? (
                    <LoaderIcon className="size-4 animate-spin" />
                  ) : (
                    <CheckIcon className="size-4" />
                  )}
                  {t.settings.skills.approveSubmission}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={rejectingSubmission !== null}
        onOpenChange={(open) => !open && setRejectingSubmission(null)}
      >
        <DialogContent className="sm:max-w-md">
          {rejectingSubmission && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {t.settings.skills.rejectSubmissionTitle.replace(
                    "{name}",
                    rejectingSubmission.skill_name,
                  )}
                </DialogTitle>
                <DialogDescription>
                  {t.settings.skills.rejectSubmissionDescription}
                </DialogDescription>
              </DialogHeader>
              <div className="flex flex-col gap-2">
                <label
                  className="text-sm font-medium"
                  htmlFor="skill-reject-reason"
                >
                  {t.settings.skills.rejectReasonLabel}
                </label>
                <Textarea
                  id="skill-reject-reason"
                  value={reason}
                  maxLength={2000}
                  placeholder={t.settings.skills.rejectReasonPlaceholder}
                  onChange={(event) => setReason(event.target.value)}
                />
              </div>
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={isRejecting}
                  onClick={() => setRejectingSubmission(null)}
                >
                  {t.common.cancel}
                </Button>
                <Button
                  variant="destructive"
                  disabled={isRejecting || reason.trim().length === 0}
                  onClick={handleReject}
                >
                  {isRejecting && (
                    <LoaderIcon className="size-4 animate-spin" />
                  )}
                  {t.settings.skills.rejectSubmission}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
