import { redirect } from "next/navigation";

/**
 * The console moved out of the workspace to `/admin`, so this path only
 * forwards old bookmarks (and the pre-move sidebar link) to the new surface.
 */
export default function AdminPage() {
  redirect("/admin/users");
}
