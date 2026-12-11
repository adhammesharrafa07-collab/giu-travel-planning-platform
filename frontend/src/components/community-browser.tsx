"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { getPosts, queryString } from "@/features/community/api";
import type { Page, Post } from "@/lib/types";
import { authorOf, idOf } from "@/lib/types";

export function CommunityBrowser({ initial, initialTag = "" }: { initial: Page<Post>; initialTag?: string }) {
  const [data, setData] = useState(initial);
  const [q, setQ] = useState("");
  const [tag, setTag] = useState(initialTag);
  const [sort, setSort] = useState("popular");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const popularTags = useMemo(() => [...new Set([initialTag, ...initial.items.flatMap((post) => post.tags ?? [])].filter(Boolean))].slice(0, 7), [initial, initialTag]);

  useEffect(() => {
    const timer = window.setTimeout(async () => {
      setLoading(true); setError("");
      try {
        const query = queryString({ page, limit: 10, q, tag, sort });
        setData(await getPosts(query));
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not load posts.");
      } finally { setLoading(false); }
    }, 220);
    return () => window.clearTimeout(timer);
  }, [q, tag, sort, page]);

  return <section className="feed-section" aria-labelledby="feed-heading">
    <div className="section-heading">
      <div><p className="eyebrow">From the community</p><h2 id="feed-heading">Good stories travel.</h2></div>
      <label className="sort-control">Sort by <select value={sort} onChange={(event) => { setSort(event.target.value); setPage(1); }}><option value="popular">Most talked about</option><option value="newest">Newest</option></select></label>
    </div>
    <div className="filter-row">
      <label className="search-box"><span className="sr-only">Search titles, stories, tags, or authors</span><span aria-hidden="true">⌕</span><input value={q} onChange={(event) => { setQ(event.target.value); setPage(1); }} placeholder="Search stories, places, people…" /></label>
      <label className="tag-filter"><span className="sr-only">Filter by tag</span><input list="community-tag-options" value={tag} onChange={(event) => { setTag(event.target.value.replace(/^#/, "")); setPage(1); }} placeholder="Filter by tag" /><datalist id="community-tag-options">{popularTags.map((item) => <option key={item} value={item} />)}</datalist></label>
    </div>
    {popularTags.length > 0 && <div className="tag-chips" aria-label="Popular tags">{popularTags.map((item) => <button type="button" className={tag === item ? "tag-chip active" : "tag-chip"} key={item} onClick={() => { setTag(tag === item ? "" : item); setPage(1); }}>#{item}</button>)}</div>}
    {error && <div className="notice notice-error" role="alert">{error} <button className="text-button" onClick={() => setPage((value) => value)}>Try again</button></div>}
    {loading && <p className="quiet-status" role="status">Finding the next good read…</p>}
    {!loading && data.items.length === 0 && <div className="empty-state"><span className="empty-icon">✳</span><h3>No stories found yet</h3><p>Try another search or clear the filters to see everything.</p><button className="button button-light" onClick={() => { setQ(""); setTag(""); setSort("newest"); setPage(1); }}>Clear filters</button></div>}
    <div className="post-grid">
    {data.items.map((post, index) => {
        const author = authorOf(post.authorId);
        const id = idOf(post.authorId);
        const excerpt = post.excerpt ?? post.content ?? "";
        return <article className={`post-card card-tone-${index % 4}`} key={post._id}>
          <Link className="card-image" href={`/community/${post._id}`} aria-label={`Read ${post.title}`}>
            {post.images?.[0]?.imageUrl ? <Image src={post.images[0].imageUrl} width={1200} height={800} unoptimized alt="" /> : <div className="image-placeholder"><span>{(post.tags?.[0] ?? "TRAVEL").toUpperCase()}</span><b>{post.title.slice(0, 1)}</b></div>}
            <span className="read-mark">↗</span>
          </Link>
          <div className="card-content">
            <div className="card-meta"><time dateTime={post.createdAt}>{new Date(post.createdAt).toLocaleDateString("en-US", { timeZone: "UTC",  month: "short", day: "numeric", year: "numeric" })}</time><span>·</span>{post.tags?.[0] ? <Link href={`/community?tag=${encodeURIComponent(post.tags[0])}`}>#{post.tags[0]}</Link> : <span>Field notes</span>}</div>
            <h3><Link href={`/community/${post._id}`}>{post.title}</Link></h3>
            <p className="card-excerpt">{excerpt.slice(0, 155)}{excerpt.length > 155 ? "…" : ""}</p>
            <div className="card-footer"><Link className="author-link" href={id ? `/authors/${id}` : "#"}><span className="avatar">{author?.name?.slice(0, 1) ?? "T"}</span><span>{author?.name ?? "Former traveler"}</span></Link><div className="card-stats"><span title="Likes">♡ {post.likeCount ?? 0}</span><span title="Comments">◌ {post.commentCount ?? 0}</span></div></div>
          </div>
        </article>;
      })}
    </div>
    {data.pagination.totalPages > 1 && <nav className="pagination" aria-label="Story pages"><button className="button button-light" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}>← Previous</button><span>Page {page} of {data.pagination.totalPages}</span><button className="button button-light" disabled={page >= data.pagination.totalPages || loading} onClick={() => setPage((value) => value + 1)}>Next →</button></nav>}
  </section>;
}
