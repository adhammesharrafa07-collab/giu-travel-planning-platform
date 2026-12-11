import type { Metadata } from "next";
import { PostEditor } from "@/components/post-editor";
import { CommunityShell } from "@/components/community-shell";
export const metadata: Metadata = { title: "Write a story" };
export default function NewPostPage() { return <CommunityShell><PostEditor /></CommunityShell>; }

export const dynamic = "force-dynamic";
