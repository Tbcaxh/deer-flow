"use client";

import {
  DownloadIcon,
  LoaderIcon,
  SendIcon,
  Share2Icon,
  SparklesIcon,
  TrashIcon,
  UploadIcon,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { type ChangeEvent, useMemo, useRef, useState } from "react";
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
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/core/auth/AuthProvider";
import { useI18n } from "@/core/i18n/hooks";
import {
  formatSkillSecurityFindings,
  MAX_SKILL_ARCHIVE_UPLOAD_BYTES,
  SkillRequestError,
} from "@/core/skills/api";
import {
  useDeleteSkill,
  useEnableSkill,
  usePublishSkill,
  useSkillSubmissions,
  useSkills,
  useSubmitSkillForReview,
  useUnpublishSkill,
  useUploadSkillArchive,
  useWithdrawSkillSubmission,
} from "@/core/skills/hooks";
import type { Skill, SkillScanWarning, SkillSubmission } from "@/core/skills/type";
import { env } from "@/env";

import { CapabilityCard, CapabilityIcon } from "./capability-card";
import { SkillDiagnostics } from "./skill-diagnostics";
import { presentSkill } from "./skill-presentation";
import { SkillSubmissionReview } from "./skill-submission-review";
import { SkillTemplateGallery } from "./skill-template-gallery";

const SkillExportDialog = dynamic(() => import("./skill-export-dialog"), {
  ssr: false,
});

// `.skill` is the archive this app exports; marketplaces distribute the same
// ZIP bytes as `.zip`. Check the suffix client-side only to fail fast — the
// backend re-validates and parses whatever arrives.
const SKILL_ARCHIVE_NAME = /\.(?:skill|zip)$/i;

export function SkillGallery({ query = "" }: { query?: string } = {}) {
  const { t } = useI18n();
  const { user } = useAuth();
  const { skills, isLoading, error } = useSkills();
  const adminRequired =
    error instanceof SkillRequestError && error.isAdminRequired;
  return (
    <div>
      {user?.system_role === "admin" &&
        env.NEXT_PUBLIC_STATIC_WEBSITE_ONLY !== "true" && (
          <SkillDiagnostics key={user.id} userId={user.id} />
        )}
      {isLoading ? (
        <div className="text-muted-foreground text-sm">{t.common.loading}</div>
      ) : adminRequired ? (
        <div className="text-muted-foreground text-sm">
          {t.settings.skills.adminRequired}
        </div>
      ) : error ? (
        <div>
          {t.common.error} {error.message}
        </div>
      ) : (
        <SkillList skills={skills} query={query} />
      )}
    </div>
  );
}

function SkillList({ skills, query }: { skills: Skill[]; query: string }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  function sourceLabel(skill: Skill) {
    if (skill.category === "public")
      return skill.origin === "managed"
        ? t.capabilities.teamSkills
        : t.capabilities.builtin;
    if (skill.category === "custom") return t.capabilities.custom;
    if (skill.category === "integrations")
      return t.capabilities.integrationSkills;
    return t.capabilities.sharedSkills;
  }

  const { user } = useAuth();
  const isAdmin = user?.system_role === "admin";
  const [exportName, setExportName] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>("public");
  const { mutate: enableSkill, isPending: isEnabling } = useEnableSkill();
  const [selectedSkill, setSelectedSkill] = useState<Skill | null>(null);
  const [pendingDeletion, setPendingDeletion] = useState<Skill | null>(null);
  const { mutate: deleteSkillMutation, isPending: isDeleting } =
    useDeleteSkill();
  const { mutate: publishMutation, isPending: isPublishing } =
    usePublishSkill();
  const { mutate: unpublishMutation, isPending: isUnpublishing } =
    useUnpublishSkill();
  const { submissions } = useSkillSubmissions();
  const { mutate: submitForReview, isPending: isSubmitting } =
    useSubmitSkillForReview();
  const { mutate: withdrawSubmission, isPending: isWithdrawing } =
    useWithdrawSkillSubmission();
  // Only the caller's own requests describe the caller's own cards. An
  // administrator's queue view contains everyone's, so it is matched by name
  // only inside the review tab.
  const ownSubmissions = useMemo(() => {
    const bySkill = new Map<string, SkillSubmission>();
    for (const submission of submissions) {
      if (submission.submitted_by !== user?.id) continue;
      if (submission.status === "approved") continue;
      if (!bySkill.has(submission.skill_name)) {
        bySkill.set(submission.skill_name, submission);
      }
    }
    return bySkill;
  }, [submissions, user?.id]);
  const selectedSubmission =
    selectedSkill?.category === "custom"
      ? ownSubmissions.get(selectedSkill.name)
      : undefined;
  const pendingReviewCount = submissions.filter(
    (submission) => submission.status === "pending",
  ).length;
  const [pendingRequest, setPendingRequest] = useState<{
    skill: Skill;
    action: "submit" | "withdraw";
    submissionId?: string;
  } | null>(null);
  const isRequestBusy = isSubmitting || isWithdrawing;
  // One dialog drives both directions: publishing puts a copy in front of every
  // user, withdrawing takes it away from all of them. Asking first keeps the
  // administrator from flipping the team's skill set with a single click.
  const [pendingPublish, setPendingPublish] = useState<{
    skill: Skill;
    action: "publish" | "unpublish";
  } | null>(null);
  const isPublishBusy = isPublishing || isUnpublishing;
  const handleConfirmPublish = () => {
    if (pendingPublish === null) return;
    const { skill, action } = pendingPublish;
    const title = presentSkill(skill, locale).title;
    const finish = () => setPendingPublish(null);
    if (action === "publish") {
      publishMutation(
        // A second publication of the same name is an explicit replacement of
        // the version the team already runs.
        { skillName: skill.name, overwrite: skill.published === true },
        {
          onSuccess: () => {
            finish();
            setSelectedSkill(null);
            toast.success(
              t.settings.skills.publishSuccess.replace("{name}", title),
            );
          },
          onError: (error) => {
            finish();
            if (error instanceof SkillRequestError && error.status === 409) {
              toast.error(t.settings.skills.publishAlreadyExists);
            } else if (
              error instanceof SkillRequestError &&
              error.isAdminRequired
            ) {
              toast.error(t.settings.skills.adminRequired);
            } else {
              toast.error(
                error instanceof Error
                  ? error.message
                  : t.settings.skills.publishFailed,
              );
            }
          },
        },
      );
      return;
    }
    unpublishMutation(skill.name, {
      onSuccess: () => {
        finish();
        setSelectedSkill(null);
        toast.success(
          t.settings.skills.unpublishSuccess.replace("{name}", title),
        );
      },
      onError: (error) => {
        finish();
        toast.error(
          error instanceof Error
            ? error.message
            : t.settings.skills.unpublishFailed,
        );
      },
    });
  };
  const handleConfirmRequest = () => {
    if (pendingRequest === null) return;
    const { skill, action, submissionId } = pendingRequest;
    const title = presentSkill(skill, locale).title;
    if (action === "withdraw") {
      if (submissionId === undefined) return;
      withdrawSubmission(submissionId, {
        onSuccess: () => {
          setPendingRequest(null);
          setSelectedSkill(null);
          toast.success(
            t.settings.skills.withdrawSuccess.replace("{name}", title),
          );
        },
        onError: (error) => {
          setPendingRequest(null);
          toast.error(
            error instanceof Error
              ? error.message
              : t.settings.skills.withdrawFailed,
          );
        },
      });
      return;
    }
    submitForReview(
      { skillName: skill.name },
      {
        onSuccess: () => {
          setPendingRequest(null);
          setSelectedSkill(null);
          toast.success(
            t.settings.skills.requestSubmitted.replace("{name}", title),
          );
        },
        onError: (error) => {
          setPendingRequest(null);
          if (error instanceof SkillRequestError && error.status === 409) {
            toast.error(t.settings.skills.requestAlreadyPending);
          } else if (
            error instanceof SkillRequestError &&
            error.status === 429
          ) {
            toast.error(t.settings.skills.requestLimitReached);
          } else if (
            error instanceof SkillRequestError &&
            error.findings.length > 0
          ) {
            toast.error(error.message, {
              description: (
                <span className="whitespace-pre-line">
                  {formatSkillSecurityFindings(error.findings)}
                </span>
              ),
            });
          } else {
            toast.error(
              error instanceof Error
                ? error.message
                : t.settings.skills.requestSubmitFailed,
            );
          }
        },
      },
    );
  };
  const handleConfirmDelete = () => {
    if (pendingDeletion === null) return;
    const name = pendingDeletion.name;
    deleteSkillMutation(name, {
      onSuccess: () => {
        setPendingDeletion(null);
        setSelectedSkill(null);
        toast.success(t.settings.skills.deleteSuccess.replace("{name}", name));
      },
      onError: (error) => {
        setPendingDeletion(null);
        if (error instanceof SkillRequestError && error.status === 404) {
          toast.error(t.settings.skills.deleteNotFound);
        } else if (
          error instanceof SkillRequestError &&
          error.isAdminRequired
        ) {
          toast.error(t.settings.skills.adminRequired);
        } else {
          toast.error(
            error instanceof Error
              ? error.message
              : t.settings.skills.deleteFailed,
          );
        }
      },
    });
  };
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { mutateAsync: uploadSkillArchive, isPending: isUploading } =
    useUploadSkillArchive();
  // A flagged executable stops the install with a 409 instead of rejecting it:
  // the archive is held here until a human reads the list and confirms.
  const [pendingWarnings, setPendingWarnings] = useState<{
    archive: File;
    warnings: SkillScanWarning[];
  } | null>(null);
  const isArchiveUploadDisabled =
    isUploading || env.NEXT_PUBLIC_STATIC_WEBSITE_ONLY === "true";
  const filteredSkills = useMemo(
    () =>
      skills.filter((skill) => {
        const presented = presentSkill(skill, locale);
        return (
          (filter === "all" || skill.category === filter) &&
          `${skill.name} ${skill.description} ${presented.title} ${presented.description}`
            .toLowerCase()
            .includes(query.trim().toLowerCase())
        );
      }),
    [skills, filter, query, locale],
  );
  const handleCreateSkill = () => {
    router.push("/workspace/chats/new?mode=skill");
  };
  const reportInstallError = (error: unknown, archive: File) => {
    if (error instanceof SkillRequestError && error.needsWarningConsent) {
      setPendingWarnings({ archive, warnings: error.scanWarnings });
      return;
    }
    if (error instanceof SkillRequestError && error.status === 409) {
      // The archive's frontmatter name already belongs to a skill in this
      // user's custom tree. Say so instead of surfacing the raw 409 detail.
      toast.error(t.settings.skills.installAlreadyExists, {
        description: t.settings.skills.installAlreadyExistsHint,
      });
      return;
    }
    if (error instanceof SkillRequestError && error.isAdminRequired) {
      toast.error(t.settings.skills.installAdminRequired);
      return;
    }
    if (
      error instanceof SkillRequestError &&
      error.code === "skill_review_unavailable"
    ) {
      toast.error(t.settings.skills.installReviewUnavailable);
      return;
    }
    if (error instanceof SkillRequestError && error.status === 413) {
      toast.error(t.settings.skills.archiveTooLarge);
      return;
    }
    if (error instanceof SkillRequestError && error.findings.length > 0) {
      toast.error(error.message, {
        description: (
          <span className="whitespace-pre-line">
            {formatSkillSecurityFindings(error.findings)}
          </span>
        ),
      });
      return;
    }
    toast.error(
      error instanceof Error ? error.message : t.settings.skills.installFailed,
    );
  };

  const handleSkillArchive = async (event: ChangeEvent<HTMLInputElement>) => {
    if (isUploading) {
      event.target.value = "";
      return;
    }
    const archive = event.target.files?.[0];
    event.target.value = "";
    if (!archive) return;
    if (!SKILL_ARCHIVE_NAME.test(archive.name)) {
      toast.error(t.settings.skills.invalidArchive);
      return;
    }
    if (archive.size > MAX_SKILL_ARCHIVE_UPLOAD_BYTES) {
      toast.error(t.settings.skills.archiveTooLarge);
      return;
    }

    try {
      const result = await uploadSkillArchive({ archive });
      if (result.success) {
        toast.success(result.message);
        setFilter("custom");
      } else {
        toast.error(result.message || t.settings.skills.installFailed);
      }
    } catch (error) {
      reportInstallError(error, archive);
    }
  };

  const handleAcceptScanWarnings = async () => {
    if (!pendingWarnings) return;
    const { archive, warnings } = pendingWarnings;
    try {
      const result = await uploadSkillArchive({
        archive,
        acceptWarnings: true,
      });
      if (result.success) {
        toast.success(
          t.settings.skills.scanWarningAccepted
            .replace("{name}", result.skill_name)
            .replace("{count}", String(warnings.length)),
        );
        setFilter("custom");
      } else {
        toast.error(result.message || t.settings.skills.installFailed);
      }
      setPendingWarnings(null);
    } catch (error) {
      setPendingWarnings(null);
      reportInstallError(error, archive);
    }
  };
  return (
    <div className="flex w-full flex-col gap-4">
      {exportName &&
        isAdmin &&
        env.NEXT_PUBLIC_STATIC_WEBSITE_ONLY !== "true" && (
          <SkillExportDialog
            key={`${user.id}:${exportName}`}
            name={exportName}
            onClose={() => setExportName(null)}
          />
        )}
      <div>
        <h2 className="text-base font-semibold">
          {t.capabilities.availableSkills}
        </h2>
        <p className="text-muted-foreground mt-1.5 text-sm">
          {t.capabilities.skillHint}
        </p>
      </div>
      <header className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <Tabs value={filter} onValueChange={setFilter}>
          <TabsList className="bg-muted/50 h-9 rounded-lg">
            <TabsTrigger value="public" className="rounded-md px-3 text-xs">
              {t.capabilities.builtin}
            </TabsTrigger>
            <TabsTrigger value="community" className="rounded-md px-3 text-xs">
              {t.capabilities.community}
            </TabsTrigger>
            <TabsTrigger value="custom" className="rounded-md px-3 text-xs">
              {t.capabilities.custom}
            </TabsTrigger>
            {isAdmin && (
              <TabsTrigger value="review" className="rounded-md px-3 text-xs">
                {t.settings.skills.reviewTab}
                {pendingReviewCount > 0 ? ` (${pendingReviewCount})` : ""}
              </TabsTrigger>
            )}
            <TabsTrigger value="all" className="rounded-md px-3 text-xs">
              {t.capabilities.allSkills}
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".skill,.zip"
            disabled={isArchiveUploadDisabled}
            className="sr-only"
            onChange={handleSkillArchive}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={isArchiveUploadDisabled}
            onClick={() => fileInputRef.current?.click()}
          >
            {isUploading ? (
              <LoaderIcon className="size-4 animate-spin" />
            ) : (
              <UploadIcon className="size-4" />
            )}
            {isUploading
              ? t.settings.skills.installingArchive
              : t.settings.skills.installFromFile}
          </Button>
          <Button size="sm" onClick={handleCreateSkill}>
            <SparklesIcon className="size-4" />
            {t.settings.skills.createSkill}
          </Button>
        </div>
      </header>
      {query.trim() &&
      (filter === "community" ||
        filter === "review" ||
        filteredSkills.length === 0) ? (
        <div className="text-muted-foreground py-20 text-center text-sm">
          {t.capabilities.noResults}
        </div>
      ) : filter === "review" ? (
        <SkillSubmissionReview />
      ) : filter === "community" ? (
        <SkillTemplateGallery
          uploadDisabled={isArchiveUploadDisabled}
          onUpload={() => fileInputRef.current?.click()}
          onViewInstalled={() => setFilter("custom")}
        />
      ) : filteredSkills.length === 0 ? (
        <EmptySkill onCreateSkill={handleCreateSkill} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filteredSkills.map((skill) => {
            const presentation = presentSkill(skill, locale);
            const submission =
              skill.category === "custom"
                ? ownSubmissions.get(skill.name)
                : undefined;
            // Public skills persist to the deployment-wide config, so only an
            // administrator may toggle them. Custom, legacy and integration
            // skills write the caller's own state file and are theirs to toggle.
            const isPublicSkillLocked = skill.category === "public" && !isAdmin;
            const baseLabel = submission
              ? `${sourceLabel(skill)} · ${
                  submission.status === "pending"
                    ? t.settings.skills.submissionPendingBadge
                    : t.settings.skills.submissionRejectedBadge
                }`
              : skill.published && skill.category === "custom"
                ? `${sourceLabel(skill)} · ${t.settings.skills.publishedBadge}`
                : sourceLabel(skill);
            const cardLabel = skill.scan_warnings?.length
              ? `${baseLabel} · ${t.settings.skills.scanWarningBadge}`
              : baseLabel;
            return (
              <CapabilityCard
                key={skill.name}
                name={presentation.title}
                description={presentation.description}
                label={cardLabel}
                icon={
                  <CapabilityIcon
                    name={skill.name}
                    skill
                    icon={presentation.icon}
                  />
                }
                status={
                  <>
                    <span
                      className={
                        skill.enabled
                          ? "size-1.5 rounded-full bg-emerald-500"
                          : "bg-muted-foreground/40 size-1.5 rounded-full"
                      }
                    />
                    {skill.enabled
                      ? t.capabilities.enabled
                      : t.capabilities.disabled}
                  </>
                }
                onDetails={() => setSelectedSkill(skill)}
                detailsLabel={`${t.capabilities.details} ${presentation.title}`}
              >
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() => setSelectedSkill(skill)}
                >
                  {t.capabilities.details}
                </Button>
                <Switch
                  aria-label={`${t.capabilities.skillEnabled} ${skill.name}`}
                  checked={skill.enabled}
                  disabled={
                    env.NEXT_PUBLIC_STATIC_WEBSITE_ONLY === "true" ||
                    isPublicSkillLocked ||
                    isEnabling
                  }
                  onCheckedChange={(enabled) =>
                    enableSkill(
                      { skillName: skill.name, enabled },
                      {
                        onError: (error) =>
                          toast.error(
                            error instanceof SkillRequestError &&
                              error.isAdminRequired
                              ? t.settings.skills.toggleAdminRequired
                              : error.message,
                          ),
                      },
                    )
                  }
                />
              </CapabilityCard>
            );
          })}
        </div>
      )}
      <Dialog
        open={pendingWarnings !== null}
        onOpenChange={(open) => !open && setPendingWarnings(null)}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t.settings.skills.scanWarningTitle}</DialogTitle>
            <DialogDescription>
              {t.settings.skills.scanWarningIntro.replace(
                "{count}",
                String(pendingWarnings?.warnings.length ?? 0),
              )}
            </DialogDescription>
          </DialogHeader>
          <ul className="max-h-64 space-y-2 overflow-y-auto rounded-lg border p-3 text-xs">
            {pendingWarnings?.warnings.map((warning, index) => {
              const critical =
                warning.severity === "CRITICAL" || warning.decision === "block";
              return (
                <li
                  key={`${warning.location}-${warning.rule_id ?? ""}-${index}`}
                  className="space-y-1"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={
                        critical
                          ? "rounded bg-red-500/15 px-1.5 py-0.5 font-medium text-red-600 dark:text-red-400"
                          : "rounded bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-700 dark:text-amber-400"
                      }
                    >
                      {critical
                        ? `CRITICAL${warning.rule_id ? ` · ${warning.rule_id}` : ""}`
                        : (warning.severity ?? "HIGH")}
                    </span>
                    <span className="font-mono break-all">
                      {warning.location}
                    </span>
                  </div>
                  <div className="text-muted-foreground">{warning.reason}</div>
                </li>
              );
            })}
          </ul>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setPendingWarnings(null)}
              disabled={isUploading}
            >
              {t.settings.skills.scanWarningCancel}
            </Button>
            <Button onClick={handleAcceptScanWarnings} disabled={isUploading}>
              {isUploading && <LoaderIcon className="size-4 animate-spin" />}
              {t.settings.skills.scanWarningConfirm}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={selectedSkill !== null}
        onOpenChange={(open) => !open && setSelectedSkill(null)}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          {selectedSkill && (
            <>
              <DialogHeader>
                <CapabilityIcon
                  name={selectedSkill.name}
                  skill
                  icon={presentSkill(selectedSkill, locale).icon}
                />
                <DialogTitle className="mt-3">
                  {presentSkill(selectedSkill, locale).title}
                </DialogTitle>
                <DialogDescription className="font-mono text-xs">
                  {selectedSkill.name}
                </DialogDescription>
              </DialogHeader>
              <div className="text-muted-foreground text-sm leading-7 whitespace-pre-wrap">
                {selectedSkill.description}
              </div>
              {(selectedSkill.scan_warnings?.length ?? 0) > 0 && (
                <div className="space-y-1 rounded-lg border border-amber-500/40 p-3 text-xs">
                  <div className="font-medium">
                    {t.settings.skills.scanWarningBadge}
                  </div>
                  {selectedSkill.scan_warnings?.map((warning, index) => (
                    <div
                      key={`${warning.location}-${warning.rule_id ?? ""}-${index}`}
                      className="text-muted-foreground"
                    >
                      <span className="font-mono break-all">
                        {warning.location}
                      </span>
                      {warning.severity === "CRITICAL" && (
                        <span className="ml-1 font-medium text-red-600 dark:text-red-400">
                          CRITICAL
                        </span>
                      )}
                      {warning.reason && ` — ${warning.reason}`}
                    </div>
                  ))}
                  <div className="text-muted-foreground">
                    {t.settings.skills.scanWarningBadgeHint}
                  </div>
                </div>
              )}
              {selectedSubmission && (
                <div className="rounded-lg border p-3 text-xs">
                  {selectedSubmission.status === "pending" ? (
                    <span className="text-muted-foreground">
                      {t.settings.skills.submissionPendingBadge} ·{" "}
                      {t.settings.skills.requestTeamPublish}
                    </span>
                  ) : (
                    <span className="text-destructive">
                      {t.settings.skills.submissionRejectionReason.replace(
                        "{reason}",
                        selectedSubmission.reason ?? "",
                      )}
                    </span>
                  )}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                <span className="text-muted-foreground text-xs">
                  {selectedSkill.license || sourceLabel(selectedSkill)}
                  {selectedSkill.published &&
                    ` · ${t.settings.skills.publishedBadge}`}
                </span>
                <div className="flex gap-2">
                  {!isAdmin &&
                    selectedSkill.category === "custom" &&
                    (selectedSubmission?.status === "pending" ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          env.NEXT_PUBLIC_STATIC_WEBSITE_ONLY === "true" ||
                          isRequestBusy
                        }
                        onClick={() => {
                          setPendingRequest({
                            skill: selectedSkill,
                            action: "withdraw",
                            submissionId: selectedSubmission.id,
                          });
                          setSelectedSkill(null);
                        }}
                      >
                        {t.settings.skills.withdrawSubmission}
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          env.NEXT_PUBLIC_STATIC_WEBSITE_ONLY === "true" ||
                          isRequestBusy
                        }
                        onClick={() => {
                          setPendingRequest({
                            skill: selectedSkill,
                            action: "submit",
                          });
                          setSelectedSkill(null);
                        }}
                      >
                        <SendIcon className="size-4" />
                        {selectedSubmission?.status === "rejected"
                          ? t.settings.skills.resubmitForReview
                          : t.settings.skills.requestTeamPublish}
                      </Button>
                    ))}
                  {isAdmin && selectedSkill.category === "custom" && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={
                        env.NEXT_PUBLIC_STATIC_WEBSITE_ONLY === "true" ||
                        isPublishBusy
                      }
                      onClick={() => {
                        setPendingPublish({
                          skill: selectedSkill,
                          action: "publish",
                        });
                        setSelectedSkill(null);
                      }}
                    >
                      <Share2Icon className="size-4" />
                      {selectedSkill.published
                        ? t.settings.skills.republishToTeam
                        : t.settings.skills.publishToTeam}
                    </Button>
                  )}
                  {isAdmin &&
                    (selectedSkill.origin === "managed" ||
                      (selectedSkill.category === "custom" &&
                        selectedSkill.published)) && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          env.NEXT_PUBLIC_STATIC_WEBSITE_ONLY === "true" ||
                          isPublishBusy
                        }
                        onClick={() => {
                          setPendingPublish({
                            skill: selectedSkill,
                            action: "unpublish",
                          });
                          setSelectedSkill(null);
                        }}
                      >
                        {t.settings.skills.unpublishSkill}
                      </Button>
                    )}
                  {selectedSkill.category === "custom" && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-destructive hover:text-destructive"
                      disabled={
                        env.NEXT_PUBLIC_STATIC_WEBSITE_ONLY === "true" ||
                        isDeleting
                      }
                      onClick={() => {
                        // Close the details dialog first: stacking two modals
                        // splits the focus trap between them for no benefit.
                        setPendingDeletion(selectedSkill);
                        setSelectedSkill(null);
                      }}
                    >
                      <TrashIcon className="size-4" />
                      {t.settings.skills.deleteSkill}
                    </Button>
                  )}
                  {isAdmin && selectedSkill.category === "custom" && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={env.NEXT_PUBLIC_STATIC_WEBSITE_ONLY === "true"}
                      onClick={() => {
                        setExportName(selectedSkill.name);
                        setSelectedSkill(null);
                      }}
                    >
                      <DownloadIcon className="size-4" />
                      {t.settings.skills.exportSkill}
                    </Button>
                  )}
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={pendingPublish !== null}
        onOpenChange={(open) => !open && setPendingPublish(null)}
      >
        <DialogContent className="sm:max-w-md">
          {pendingPublish && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {pendingPublish.action === "unpublish"
                    ? t.settings.skills.unpublishTitle.replace(
                        "{name}",
                        presentSkill(pendingPublish.skill, locale).title,
                      )
                    : pendingPublish.skill.published
                      ? t.settings.skills.publishOverwriteTitle
                      : t.settings.skills.publishTitle}
                </DialogTitle>
                <DialogDescription>
                  {pendingPublish.action === "unpublish"
                    ? t.settings.skills.unpublishDescription
                    : pendingPublish.skill.published
                      ? t.settings.skills.publishOverwriteDescription.replace(
                          "{name}",
                          presentSkill(pendingPublish.skill, locale).title,
                        )
                      : t.settings.skills.publishDescription.replace(
                          "{name}",
                          presentSkill(pendingPublish.skill, locale).title,
                        )}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={isPublishBusy}
                  onClick={() => setPendingPublish(null)}
                >
                  {t.common.cancel}
                </Button>
                <Button
                  variant={
                    pendingPublish.action === "unpublish"
                      ? "destructive"
                      : "default"
                  }
                  disabled={isPublishBusy}
                  onClick={handleConfirmPublish}
                >
                  {isPublishBusy
                    ? t.common.loading
                    : pendingPublish.action === "unpublish"
                      ? t.settings.skills.unpublishSkill
                      : t.settings.skills.publishToTeam}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={pendingRequest !== null}
        onOpenChange={(open) => !open && setPendingRequest(null)}
      >
        <DialogContent className="sm:max-w-md">
          {pendingRequest && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {pendingRequest.action === "withdraw"
                    ? t.settings.skills.withdrawSubmissionTitle.replace(
                        "{name}",
                        presentSkill(pendingRequest.skill, locale).title,
                      )
                    : t.settings.skills.requestTeamPublishTitle.replace(
                        "{name}",
                        presentSkill(pendingRequest.skill, locale).title,
                      )}
                </DialogTitle>
                <DialogDescription>
                  {pendingRequest.action === "withdraw"
                    ? t.settings.skills.withdrawSubmissionDescription
                    : t.settings.skills.requestTeamPublishDescription}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={isRequestBusy}
                  onClick={() => setPendingRequest(null)}
                >
                  {t.common.cancel}
                </Button>
                <Button
                  variant={
                    pendingRequest.action === "withdraw"
                      ? "destructive"
                      : "default"
                  }
                  disabled={isRequestBusy}
                  onClick={handleConfirmRequest}
                >
                  {isRequestBusy
                    ? t.common.loading
                    : pendingRequest.action === "withdraw"
                      ? t.settings.skills.withdrawSubmission
                      : t.settings.skills.requestTeamPublish}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={pendingDeletion !== null}
        onOpenChange={(open) => !open && setPendingDeletion(null)}
      >
        <DialogContent className="sm:max-w-md">
          {pendingDeletion && (
            <>
              <DialogHeader>
                <DialogTitle>{t.settings.skills.deleteSkillTitle}</DialogTitle>
                <DialogDescription>
                  {t.settings.skills.deleteSkillDescription.replace(
                    "{name}",
                    presentSkill(pendingDeletion, locale).title,
                  )}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={isDeleting}
                  onClick={() => setPendingDeletion(null)}
                >
                  {t.common.cancel}
                </Button>
                <Button
                  variant="destructive"
                  disabled={isDeleting}
                  onClick={handleConfirmDelete}
                >
                  {isDeleting
                    ? t.common.loading
                    : t.settings.skills.deleteSkill}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function EmptySkill({ onCreateSkill }: { onCreateSkill: () => void }) {
  const { t } = useI18n();
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SparklesIcon />
        </EmptyMedia>
        <EmptyTitle>{t.settings.skills.emptyTitle}</EmptyTitle>
        <EmptyDescription>
          {t.settings.skills.emptyDescription}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button onClick={onCreateSkill}>{t.settings.skills.emptyButton}</Button>
      </EmptyContent>
    </Empty>
  );
}
