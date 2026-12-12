"use client";

import { useEffect } from "react";

import { ModelSettingsPage } from "@/components/workspace/settings/model-settings-page";
import { useI18n } from "@/core/i18n/hooks";

export default function AdminModelsRoute() {
  const { t } = useI18n();
  useEffect(() => {
    document.title = `${t.admin.navModels} - ${t.pages.appName}`;
  }, [t.admin.navModels, t.pages.appName]);
  // Shared models are deployment-wide: the page they used to live on is a
  // console section now, so it renders inside the console shell instead of the
  // settings dialog every account can open.
  return (
    <div className="mx-auto w-full max-w-5xl p-4 md:p-6">
      <ModelSettingsPage />
    </div>
  );
}
