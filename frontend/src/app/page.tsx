import { redirect } from "next/navigation";

import { getServerSideUser } from "@/core/auth/server";
import { ACCOUNT_DISABLED_LOGIN_URL, assertNever } from "@/core/auth/types";

// The product has no public marketing page: the site root is an entry point
// that forwards to the workspace or to the sign-in form, using the same
// server-side auth verdict the workspace layout trusts.
export const dynamic = "force-dynamic";

export default async function RootPage() {
  const result = await getServerSideUser();

  switch (result.tag) {
    case "authenticated":
      redirect("/workspace");
    case "needs_setup":
    case "system_setup_required":
      redirect("/setup");
    case "account_disabled":
      redirect(ACCOUNT_DISABLED_LOGIN_URL);
    case "unauthenticated":
    // The login page renders its own "service unavailable" banner and retry
    // button, so an unreachable Gateway lands there rather than on a blank
    // error page.
    case "gateway_unavailable":
      redirect("/login");
    case "config_error":
      throw new Error(result.message);
    default:
      assertNever(result);
  }
}
