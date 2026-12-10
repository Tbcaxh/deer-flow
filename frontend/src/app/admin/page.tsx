import { redirect } from "next/navigation";

/** The console opens on account management, its most-used section. */
export default function AdminPage() {
  redirect("/admin/users");
}
