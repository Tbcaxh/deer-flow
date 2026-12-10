import { redirect } from "next/navigation";

import { AdminShell } from "@/components/admin/admin-shell";
import { GatewayOfflineFallback } from "@/components/workspace/gateway-offline-fallback";
import { WorkspaceLoginRedirect } from "@/components/workspace/workspace-login-redirect";
import { AuthProvider } from "@/core/auth/AuthProvider";
import { getServerSideUser } from "@/core/auth/server";
import { ACCOUNT_DISABLED_LOGIN_URL, assertNever } from "@/core/auth/types";
import { I18nProvider } from "@/core/i18n/context";
import { detectLocaleServer } from "@/core/i18n/server";

export const dynamic = "force-dynamic";

/**
 * The operator console is its own surface, outside the workspace shell: it
 * replaces the platform sidebar with the console's rail, so account work is
 * never mixed with chats and projects. Authentication is decided here, before
 * any child renders — the API behind these pages is admin-only, so a signed-in
 * non-admin is sent back to the platform rather than shown an empty console.
 */
export default async function AdminLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const locale = await detectLocaleServer();
  const result = await getServerSideUser();

  let content: React.ReactNode;

  switch (result.tag) {
    case "authenticated":
      if (result.user.system_role !== "admin") {
        redirect("/workspace");
      }
      content = (
        <AuthProvider initialUser={result.user}>
          <AdminShell>{children}</AdminShell>
        </AuthProvider>
      );
      break;
    case "needs_setup":
    case "system_setup_required":
      redirect("/setup");
    case "unauthenticated":
      // Not redirect(): a layout cannot read the request URL, so the browser
      // carries `/admin/...` into the `next` param instead.
      content = <WorkspaceLoginRedirect />;
      break;
    case "account_disabled":
      redirect(ACCOUNT_DISABLED_LOGIN_URL);
    case "gateway_unavailable":
      content = (
        <GatewayOfflineFallback renderBanner>
          <AdminShell>{children}</AdminShell>
        </GatewayOfflineFallback>
      );
      break;
    case "config_error":
      throw new Error(result.message);
    default:
      assertNever(result);
  }

  return <I18nProvider initialLocale={locale}>{content}</I18nProvider>;
}
