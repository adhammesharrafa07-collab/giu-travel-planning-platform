import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { authorOf } from "@/lib/types";
import { CommunityShell } from "@/components/community-shell";
import { loadCommunityAuthor } from "@/features/community/server";
import { demoMode } from "@/lib/api";
import { CommunityAuthorClient } from "@/components/community-author-client";
import { AuthorItineraries } from "@/components/author-itineraries";

export const revalidate = 60;
export function generateStaticParams() { return []; }
type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const [id, , revision] = (await params).id.split("~"); const result = await loadCommunityAuthor(id, 1, 10, revision);
  return result ? { title: `${result.author.name} — travel notes`, description: `Published travel stories by ${result.author.name}.` } : { title: demoMode ? "Traveler — travel notes" : "Traveler not found", description: demoMode ? "Published travel stories from the community." : undefined };
}
export default async function AuthorPage({ params }: Props) {
  const [id, pageNumber, revision] = (await params).id.split("~");
  if (!demoMode && !/^[a-f0-9]{24}$/i.test(id)) notFound();
  const parsedPage = Number(pageNumber ?? 1);
  const page = Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const result = await loadCommunityAuthor(id, page, 10, revision);
  if (!result && demoMode) return <CommunityShell><CommunityAuthorClient authorId={id} /></CommunityShell>;
  if (!result) notFound();
  const { author, posts } = result;
  return <CommunityShell><main className="page-wrap author-page"><Link href="/community" className="back-link">← Back to stories</Link><section className="author-hero"><span className="avatar avatar-xl">{author.name.slice(0, 1)}</span><div><p className="eyebrow">Traveler & storyteller</p><h1>{author.name}</h1><p>Sharing field notes since {author.createdAt ? new Date(author.createdAt).toLocaleDateString(undefined, { month: "long", year: "numeric" }) : "the road began"} · {posts.pagination.total} published {posts.pagination.total === 1 ? "story" : "stories"}</p></div></section><section className="feed-section"><div className="section-heading"><div><p className="eyebrow">Published notes</p><h2>Stories by {author.name.split(" ")[0]}.</h2></div></div><div className="post-grid">{posts.items.map((post, index) => { const postAuthor = authorOf(post.authorId); const excerpt = post.excerpt ?? post.content ?? ""; return <article className={`post-card card-tone-${index % 4}`} key={post._id}><Link className="card-image" href={`/community/${post._id}`}>{post.images?.[0]?.imageUrl ? <Image src={post.images[0].imageUrl} width={1200} height={800} unoptimized alt="" /> : <div className="image-placeholder"><span>{post.tags?.[0] ?? "FIELD NOTES"}</span><b>{post.title.slice(0, 1)}</b></div>}<span className="read-mark">↗</span></Link><div className="card-content"><div className="card-meta"><time dateTime={post.createdAt}>{new Date(post.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</time><span>·</span><span>{post.tags?.[0] ? `#${post.tags[0]}` : "Field notes"}</span></div><h3><Link href={`/community/${post._id}`}>{post.title}</Link></h3><p className="card-excerpt">{excerpt.slice(0, 150)}{excerpt.length > 150 ? "…" : ""}</p><div className="card-footer"><span className="author-link"><span className="avatar">{postAuthor?.name?.slice(0, 1) ?? "T"}</span><span>{postAuthor?.name ?? author.name}</span></span><div className="card-stats"><span>♡ {post.likeCount ?? 0}</span><span>◌ {post.commentCount ?? 0}</span></div></div></div></article>; })}</div>{!posts.items.length && <div className="empty-state"><span className="empty-icon">✳</span><h3>No published stories yet</h3><p>Check back after their next journey.</p></div>}{posts.pagination.totalPages > 1 && <nav className="pagination" aria-label="Author story pages">{page <= 1 ? <span className="button button-light disabled" aria-disabled="true">← Previous</span> : <Link className="button button-light" href={`/authors/${encodeURIComponent(id)}?page=${page - 1}`}>← Previous</Link>}<span>Page {posts.pagination.page} of {posts.pagination.totalPages}</span>{page >= posts.pagination.totalPages ? <span className="button button-light disabled" aria-disabled="true">Next →</span> : <Link className="button button-light" href={`/authors/${encodeURIComponent(id)}?page=${page + 1}`}>Next →</Link>}</nav>}</section><AuthorItineraries itineraries={result.publicItineraries ?? []} /></main></CommunityShell>;
}
