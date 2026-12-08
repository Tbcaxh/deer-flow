"use client";

import { useEffect } from "react";

import { AdminConsole } from "@/components/workspace/admin/admin-console";
import {
  WorkspaceContainer,
  WorkspaceHeader,
} from "@/components/workspace/workspace-container";
import { useAuth } from "@/core/auth/AuthProvider";
import { useI18n } from "@/core/i18n/hooks";

/**
 * Operator console. The guard here is a UX affordance, not the security
 * boundary: every endpoint it calls re-checks the admin role server-side, so a
 * user who reaches this route directly gets 403s, not data.
 */
export default function AdminPage() {
  const { t } = useI18n();
  const { user } = useAuth();

  useEffect(() => {
    document.title = `${t.admin.title} - ${t.pages.appName}`;
  }, [t.admin.title, t.pages.appName]);

  return (
    <WorkspaceContainer>
      <WorkspaceHeader />
      <main className="min-h-0 flex-1 overflow-y-auto">
        {user?.system_role === "admin" ? (
          <AdminConsole />
        ) : (
          <p className="text-muted-foreground p-6 text-sm">
            {t.admin.adminOnly}
          </p>
        )}
      </main>
    </WorkspaceContainer>
  );
}
