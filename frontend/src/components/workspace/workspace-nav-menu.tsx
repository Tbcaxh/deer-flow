"use client";

import { SettingsIcon, ShieldCheckIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { useAuth } from "@/core/auth/AuthProvider";
import { useI18n } from "@/core/i18n/hooks";

import { useSettingsDialog } from "./settings";
import { useWorkspaceSidebarExpanded } from "./workspace-sidebar-frame";

function NavMenuButtonContent({
  isSidebarOpen,
  label,
  icon: Icon,
}: {
  isSidebarOpen: boolean;
  label: string;
  icon: typeof SettingsIcon;
}) {
  return isSidebarOpen ? (
    <div className="text-muted-foreground flex w-full items-center gap-2 text-left text-sm">
      <Icon className="size-4" />
      <span>{label}</span>
    </div>
  ) : (
    <div className="flex size-full items-center justify-center">
      <Icon className="text-muted-foreground size-4" />
    </div>
  );
}

/**
 * The sidebar's bottom entries. Settings opens the dialog directly: the menu
 * that used to hang off it held vendor links (official site, GitHub, issue
 * tracker, support mail) and an About page, none of which belong to this
 * deployment.
 *
 * Administrators get the console above it. That entry navigates to `/admin`
 * rather than opening a panel, because the console is a separate surface with
 * its own rail — it used to be a settings section, which put account work in
 * the same dialog as personal preferences.
 */
export function WorkspaceNavMenu() {
  const { openSettings } = useSettingsDialog();
  const { user } = useAuth();
  const [mounted, setMounted] = useState(false);
  const isSidebarOpen = useWorkspaceSidebarExpanded();
  const { t } = useI18n();
  const isAdmin = user?.system_role === "admin";

  useEffect(() => {
    setMounted(true);
  }, []);

  const settingsContent = (
    <NavMenuButtonContent
      isSidebarOpen={isSidebarOpen}
      label={t.common.settings}
      icon={SettingsIcon}
    />
  );

  return (
    <SidebarMenu className="w-full">
      {isAdmin && (
        <SidebarMenuItem>
          <SidebarMenuButton size="lg" asChild>
            <Link href="/admin" aria-label={t.admin.title}>
              <NavMenuButtonContent
                isSidebarOpen={isSidebarOpen}
                label={t.admin.title}
                icon={ShieldCheckIcon}
              />
            </Link>
          </SidebarMenuButton>
        </SidebarMenuItem>
      )}
      <SidebarMenuItem>
        {mounted ? (
          <SidebarMenuButton
            size="lg"
            onClick={() => {
              openSettings("appearance");
            }}
          >
            {settingsContent}
          </SidebarMenuButton>
        ) : (
          <SidebarMenuButton size="lg" className="pointer-events-none">
            {settingsContent}
          </SidebarMenuButton>
        )}
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
