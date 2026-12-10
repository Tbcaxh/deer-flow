"use client";

import { useEffect } from "react";

import { AdminUsersPage } from "@/components/admin/admin-users-page";
import { useI18n } from "@/core/i18n/hooks";

export default function AdminUsersRoute() {
  const { t } = useI18n();
  useEffect(() => {
    document.title = `${t.admin.navUsers} - ${t.pages.appName}`;
  }, [t.admin.navUsers, t.pages.appName]);
  return <AdminUsersPage />;
}
