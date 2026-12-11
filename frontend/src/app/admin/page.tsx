import type { Metadata } from "next";
import { AdminDashboard } from "@/components/admin/admin-dashboard";
import { requireRoleOrFallThrough } from "@/lib/server-session";

// PDF section 9: admin dashboards use Dynamic SSR. The role gate runs on the
// server for every request; the interactive dashboard is a Client Component.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Admin workspace | GIU Travel", robots: { index: false, follow: false } };

export default async function AdminPage() {
  await requireRoleOrFallThrough(["admin"]);
  return <AdminDashboard />;
}
