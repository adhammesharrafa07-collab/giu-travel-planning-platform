import type { Metadata } from "next";
import { CommunityShell } from "@/components/community-shell";

export const metadata: Metadata = { title: "Community" };

export default function CommunityLayout({ children }: { children: React.ReactNode }) {
  return <CommunityShell>{children}</CommunityShell>;
}
