"use client";

import { MessageSquarePlus } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

import { useWorkspaceSidebarExpanded } from "./workspace-sidebar-frame";
import { WorkspaceSidebarTrigger } from "./workspace-sidebar-trigger";

export function WorkspaceHeader({ className }: { className?: string }) {
  const { t } = useI18n();
  const isSidebarOpen = useWorkspaceSidebarExpanded();
  const pathname = usePathname();
  return (
    <>
      <div className={cn("flex h-12 flex-col justify-center", className)}>
        {!isSidebarOpen ? (
          // The rail only has room for one affordance. It shows the expand
          // control rather than a brand glyph: the glyph looked like a word
          // instead of something to click, so the rail read as having no way
          // back to the full sidebar.
          <div className="flex w-full items-center justify-center">
            <WorkspaceSidebarTrigger />
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <div className="text-primary ml-2 cursor-default font-serif">
              {t.pages.appName}
            </div>
            <WorkspaceSidebarTrigger />
          </div>
        )}
      </div>
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton
            isActive={pathname === "/workspace/chats/new"}
            asChild
          >
            <Link className="text-muted-foreground" href="/workspace/chats/new">
              <MessageSquarePlus size={16} />
              <span>{t.sidebar.newChat}</span>
            </Link>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    </>
  );
}
