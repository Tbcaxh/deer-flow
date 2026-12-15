"use client";

import { CheckIcon, PlusIcon, UploadIcon } from "lucide-react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { useI18n } from "@/core/i18n/hooks";
import { useSkillTemplates } from "@/core/skills/hooks";
import { skillTemplateChatHref } from "@/core/skills/template-prompt";
import type { SkillTemplate } from "@/core/skills/type";

import { CapabilityCard, CapabilityIcon } from "./capability-card";

/**
 * The community tab: preset templates, each of which opens a new chat with a
 * prepared prompt rather than installing anything itself.
 *
 * Squashing the card's "add" into an install would put the prompt's provenance
 * on the server and the package's provenance in the agent's hands anyway —
 * creating it in the chat keeps one visible path, and SkillScan still gates
 * whatever gets written.
 */
export function SkillTemplateGallery({
  onUpload,
  uploadDisabled,
  onViewInstalled,
}: {
  onUpload: () => void;
  uploadDisabled: boolean;
  /** Jump to the caller's own skills, where the built skill now lives. */
  onViewInstalled: () => void;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const { templates, isLoading, error } = useSkillTemplates();

  if (isLoading) {
    return (
      <div className="text-muted-foreground py-20 text-center text-sm">
        {t.capabilities.templatesLoading}
      </div>
    );
  }

  if (error || templates.length === 0) {
    return (
      <div className="mt-5 flex flex-col items-center gap-3 rounded-2xl border border-dashed py-16 text-center">
        <p className="text-sm font-medium">{t.capabilities.communityTitle}</p>
        <p className="text-muted-foreground max-w-md text-[13px] leading-5">
          {error
            ? t.capabilities.templatesFailed
            : t.capabilities.communityDescription}
        </p>
        <Button variant="outline" disabled={uploadDisabled} onClick={onUpload}>
          <UploadIcon />
          {t.settings.skills.installFromFile}
        </Button>
      </div>
    );
  }

  return (
    <div className="mt-5 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-medium">{t.capabilities.communityTitle}</p>
          <p className="text-muted-foreground mt-1 max-w-2xl text-[13px] leading-5">
            {t.capabilities.templatesHint}
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={uploadDisabled}
          onClick={onUpload}
        >
          <UploadIcon className="size-4" />
          {t.settings.skills.installFromFile}
        </Button>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {templates.map((template) => (
          <TemplateCard
            key={template.id}
            template={template}
            onAdd={() => router.push(skillTemplateChatHref(template.id))}
            onView={onViewInstalled}
          />
        ))}
      </div>
    </div>
  );
}

function TemplateCard({
  template,
  onAdd,
  onView,
}: {
  template: SkillTemplate;
  onAdd: () => void;
  onView: () => void;
}) {
  const { t } = useI18n();

  return (
    <CapabilityCard
      name={template.name}
      description={template.description}
      label={template.category}
      icon={<CapabilityIcon name={template.name} skill />}
      status={
        template.installed ? (
          <span className="flex items-center gap-1.5">
            <CheckIcon className="size-3.5" />
            {t.capabilities.templateAddedBadge}
          </span>
        ) : null
      }
    >
      <Button
        size="sm"
        variant={template.installed ? "outline" : "default"}
        onClick={template.installed ? onView : onAdd}
      >
        {template.installed ? (
          <CheckIcon className="size-4" />
        ) : (
          <PlusIcon className="size-4" />
        )}
        {template.installed
          ? t.capabilities.templateView
          : t.capabilities.templateAdd}
      </Button>
    </CapabilityCard>
  );
}
