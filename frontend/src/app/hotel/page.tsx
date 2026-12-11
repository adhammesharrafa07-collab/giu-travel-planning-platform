import type { Metadata } from "next";
import { ProviderDashboard } from "@/components/member5/provider-dashboard";
import { requireRoleOrFallThrough } from "@/lib/server-session";

// PDF section 9: moderator dashboards use Dynamic SSR with a server-side role gate.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Hotel workspace | GIU Travel", robots: { index: false, follow: false } };

export default async function HotelWorkspacePage() {
  await requireRoleOrFallThrough(["hotel_moderator"]);
  return <ProviderDashboard role="hotel_moderator" />;
}
