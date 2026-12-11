import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PostDetail } from "@/components/post-detail";
import { loadCommunityPost } from "@/features/community/server";
import { demoMode } from "@/lib/api";

export const revalidate = 60;
export function generateStaticParams() { return []; }
type Props = { params: Promise<{ id: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  // No revision: a non-public post (see StoryPage). Fetching it here would make this cached page dynamic.
  const [id, , revision] = (await params).id.split("~"); const post = revision || demoMode ? await loadCommunityPost(id, revision) : null;
  if (!post && !revision && !demoMode) return { title: "Story | GIU Travel", robots: { index: false } };
  if (post) return { title: post.title, description: post.content.slice(0, 155), openGraph: { title: post.title, description: post.content.slice(0, 155), images: post.images?.[0]?.imageUrl ? [post.images[0].imageUrl] : [] } };
  return demoMode
    ? { title: "Travel story | GIU Travel", description: "Read travel stories and practical local notes from the GIU Travel community." }
    : { title: "Story not found" };
}
export default async function StoryPage({ params }: Props) {
  const [id, , revision] = (await params).id.split("~");
  if (!/^[a-f0-9]{24}$/i.test(id) && !demoMode) notFound();
  const post = revision || demoMode ? await loadCommunityPost(id, revision) : null;
  // Without a revision, the middleware let a signed-in visitor through for a post that is not public
  // (their own draft or hidden post, or an admin): it is loaded in the browser with the visitor's cookies.
  if (!post && !demoMode && revision) notFound();
  const initialPost = post ?? { _id: id, title: "", content: "", tags: [], status: "published" as const, images: [], createdAt: new Date().toISOString(), authorId: "" };
  return <PostDetail initialPost={initialPost} loadFromClient={!post} />;
}
