"use client";

import { useEffect } from "react";

import { AdminRequestsPage } from "@/components/admin/admin-requests-page";
import { useI18n } from "@/core/i18n/hooks";

export default function AdminRequestsRoute() {
  const { t } = useI18n();
  useEffect(() => {
    document.title = `${t.admin.navRequests} - ${t.pages.appName}`;
  }, [t.admin.navRequests, t.pages.appName]);
  return <AdminRequestsPage />;
}
