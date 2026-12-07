import type { Metadata } from "next";
import { PostEditor } from "@/components/post-editor";
import { CommunityShell } from "@/components/community-shell";
export const metadata: Metadata = { title: "Edit story" };
type Props = { params: Promise<{ id: string }> };
export default async function EditPostPage({ params }: Props) { const { id } = await params; return <CommunityShell><PostEditor postId={id} /></CommunityShell>; }
