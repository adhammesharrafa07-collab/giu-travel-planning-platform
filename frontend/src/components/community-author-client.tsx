"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { api } from "@/features/community/api";
import type { Page, Post, User } from "@/lib/types";
import { authorOf } from "@/lib/types";
import { AuthorItineraries } from "@/components/author-itineraries";
import type { PublicItinerarySummary } from "@/features/community/server";

type AuthorPageData = { author: User; posts: Page<Post>; publicItineraries: PublicItinerarySummary[] };

export function CommunityAuthorClient({ authorId }: { authorId: string }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AuthorPageData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api<AuthorPageData>(`/authors/${encodeURIComponent(authorId)}?page=${page}&limit=10`)
      .then((result) => { if (active) { setData(result); setError(""); } })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Traveler not found."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [authorId, page]);

  if (loading) return <main className="page-wrap"><p className="quiet-status" role="status">Loading traveler…</p></main>;
  if (error || !data) return <main className="page-wrap not-found"><Link href="/community" className="back-link">← Back to stories</Link><h1>Traveler not found.</h1><p className="notice notice-error" role="alert">{error || "No published stories are available for this traveler."}</p></main>;
  const { author, posts } = data;
  return <main className="page-wrap author-page">
    <Link href="/community" className="back-link">← Back to stories</Link>
    <section className="author-hero"><span className="avatar avatar-xl">{author.name.slice(0, 1)}</span><div><p className="eyebrow">Traveler & storyteller</p><h1>{author.name}</h1><p>Sharing field notes since {author.createdAt ? new Date(author.createdAt).toLocaleDateString("en-US", { timeZone: "UTC",  month: "long", year: "numeric" }) : "the road began"} · {posts.pagination.total} published {posts.pagination.total === 1 ? "story" : "stories"}</p></div></section>
    <section className="feed-section"><div className="section-heading"><div><p className="eyebrow">Published notes</p><h2>Stories by {author.name.split(" ")[0]}.</h2></div></div>
      <div className="post-grid">{posts.items.map((post, index) => { const postAuthor = authorOf(post.authorId); const excerpt = post.excerpt ?? post.content ?? ""; return <article className={`post-card card-tone-${index % 4}`} key={post._id}><Link className="card-image" href={`/community/${post._id}`}>{post.images?.[0]?.imageUrl ? <Image src={post.images[0].imageUrl} width={1200} height={800} unoptimized alt="" /> : <div className="image-placeholder"><span>{post.tags?.[0] ?? "FIELD NOTES"}</span><b>{post.title.slice(0, 1)}</b></div>}<span className="read-mark">↗</span></Link><div className="card-content"><div className="card-meta"><time dateTime={post.createdAt}>{new Date(post.createdAt).toLocaleDateString("en-US", { timeZone: "UTC",  month: "short", day: "numeric", year: "numeric" })}</time><span>·</span><span>{post.tags?.[0] ? `#${post.tags[0]}` : "Field notes"}</span></div><h3><Link href={`/community/${post._id}`}>{post.title}</Link></h3><p className="card-excerpt">{excerpt.slice(0, 150)}{excerpt.length > 150 ? "…" : ""}</p><div className="card-footer"><span className="author-link"><span className="avatar">{postAuthor?.name?.slice(0, 1) ?? "T"}</span><span>{postAuthor?.name ?? author.name}</span></span><div className="card-stats"><span>♡ {post.likeCount ?? 0}</span><span>◌ {post.commentCount ?? 0}</span></div></div></div></article>; })}</div>
      {!posts.items.length && <div className="empty-state"><span className="empty-icon">✳</span><h3>No published stories yet</h3><p>Check back after their next journey.</p></div>}
      {posts.pagination.totalPages > 1 && <nav className="pagination" aria-label="Author story pages"><button className="button button-light" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>← Previous</button><span>Page {page} of {posts.pagination.totalPages}</span><button className="button button-light" disabled={page >= posts.pagination.totalPages} onClick={() => setPage((value) => Math.min(posts.pagination.totalPages, value + 1))}>Next →</button></nav>}
    </section>
    <AuthorItineraries itineraries={data.publicItineraries ?? []} />
  </main>;
}
