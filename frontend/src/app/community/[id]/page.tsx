import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PostDetail } from "@/components/post-detail";
import { loadCommunityPost } from "@/features/community/server";
import { demoMode } from "@/lib/api";

export const revalidate = 60;
type Props = { params: Promise<{ id: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params; const post = await loadCommunityPost(id);
  if (post) return { title: post.title, description: post.content.slice(0, 155), openGraph: { title: post.title, description: post.content.slice(0, 155), images: post.images?.[0]?.imageUrl ? [post.images[0].imageUrl] : [] } };
  return demoMode
    ? { title: "Travel story | GIU Travel", description: "Read travel stories and practical local notes from the GIU Travel community." }
    : { title: "Story not found" };
}
export default async function StoryPage({ params }: Props) {
  const { id } = await params; const post = await loadCommunityPost(id);
  if (!post && !demoMode) notFound();
  const initialPost = post ?? { _id: id, title: "", content: "", tags: [], status: "published" as const, images: [], createdAt: new Date().toISOString(), authorId: "" };
  return <PostDetail initialPost={initialPost} loadFromClient={!post} />;
}
