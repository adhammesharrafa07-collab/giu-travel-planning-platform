import type { Metadata } from "next";
import { AccountWorkspace } from "@/components/account/account-workspace";
import { requireRoleOrFallThrough } from "@/lib/server-session";

// Private account page: Dynamic SSR (never cached) with an interactive Client Component.
// All roles may open their own profile and password settings (ACC-08/ACC-09).
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "My account | GIU Travel", robots: { index: false, follow: false } };

export default async function AccountPage() {
  await requireRoleOrFallThrough(["tourist", "admin", "airline_moderator", "hotel_moderator"]);
  return <AccountWorkspace />;
}
