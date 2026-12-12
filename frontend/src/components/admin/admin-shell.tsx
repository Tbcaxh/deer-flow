"use client";

import {
  ArrowLeftIcon,
  BotIcon,
  InboxIcon,
  ShieldCheckIcon,
  UsersRoundIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { QueryClientProvider } from "@/components/query-client-provider";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/admin/users", icon: UsersRoundIcon, label: "navUsers" },
  { href: "/admin/requests", icon: InboxIcon, label: "navRequests" },
  { href: "/admin/models", icon: BotIcon, label: "navModels" },
] as const;

/**
 * Chrome for the operator console, which lives outside the workspace shell:
 * it carries its own rail so the platform sidebar (chats, agents, projects)
 * is not visible while someone is editing accounts. The rail lists the console
 * sections and ends with the way back to the platform.
 */
export function AdminShell({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const pathname = usePathname();

  return (
    <div className="bg-background flex h-screen w-full flex-col md:flex-row">
      <aside className="bg-sidebar flex shrink-0 flex-col border-b md:h-full md:w-64 md:border-e md:border-b-0">
        <div className="flex h-14 shrink-0 items-center gap-2 px-4">
          <ShieldCheckIcon className="size-4" />
          <h1 className="font-serif text-lg leading-none">{t.admin.title}</h1>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-2 pb-2 md:flex-col md:overflow-visible">
          {NAV_ITEMS.map(({ href, icon: Icon, label }) => {
            const active =
              pathname === href || pathname?.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex shrink-0 items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  active
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Icon className="size-4" />
                <span>{t.admin[label]}</span>
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto border-t p-2">
          <Link
            href="/workspace"
            className="text-muted-foreground hover:bg-muted hover:text-foreground flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors"
          >
            <ArrowLeftIcon className="size-4" />
            <span>{t.admin.backToPlatform}</span>
          </Link>
        </div>
      </aside>
      <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        {/* Console sections that edit deployment-wide state (the shared model
            catalog) read and write through react-query. The workspace shell
            mounts this client; the console lives outside it, so it mounts its
            own instead of making every section carry a provider. */}
        <QueryClientProvider>{children}</QueryClientProvider>
      </main>
    </div>
  );
}
