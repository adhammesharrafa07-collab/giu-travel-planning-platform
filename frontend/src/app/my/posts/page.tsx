import type { Metadata } from "next";
import { MyPosts } from "@/components/my-posts";
import { CommunityShell } from "@/components/community-shell";
export const metadata: Metadata = { title: "My stories" };
export default function MyPostsPage() { return <CommunityShell><MyPosts /></CommunityShell>; }

export const dynamic = "force-dynamic";
