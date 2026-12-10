"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { api, getCurrentUser } from "@/features/community/api";
import type { Page, Post, User } from "@/lib/types";

const PAGE_SIZE = 10;

export function MyPosts() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (requestedPage = 1) => {
    setLoading(true); setError("");
    try {
      const current = await getCurrentUser();
      setUser(current);
      let pageToLoad = requestedPage;
      let result = await api<Page<Post>>(`/posts/mine?page=${pageToLoad}&limit=${PAGE_SIZE}`);
      while (!result.items.length && pageToLoad > 1 && pageToLoad > result.pagination.totalPages) {
        pageToLoad -= 1;
        result = await api<Page<Post>>(`/posts/mine?page=${pageToLoad}&limit=${PAGE_SIZE}`);
      }
      setPosts(result.items); setPage(pageToLoad); setTotalPages(result.pagination.totalPages);
    } catch (cause) {
      if ((cause as { status?: number }).status === 401) router.replace(`/login?returnTo=${encodeURIComponent("/my/posts")}`);
      else setError(cause instanceof Error ? cause.message : "Could not load your posts.");
    } finally { setLoading(false); }
  }, [router]);

  useEffect(() => { void load(1); }, [load]);

  async function remove(post: Post) {
    if (!window.confirm(`Delete “${post.title}”? This also removes its comments and images.`)) return;
    try {
      await api(`/posts/${post._id}`, { method: "DELETE" });
      await load(posts.length === 1 && page > 1 ? page - 1 : page);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not delete the story."); }
  }

  return <main className="page-wrap dashboard-page">
    <div className="dashboard-heading"><div><p className="eyebrow">Your travel journal</p><h1>{user ? `Welcome, ${user.name.split(" ")[0]}.` : "My stories"}</h1><p>Drafts and published stories, all in one place.</p></div><Link className="button button-dark" href="/my/posts/new">Write a story <span aria-hidden="true">↗</span></Link></div>
    {error && <p className="notice notice-error" role="alert">{error} <button className="text-button" onClick={() => void load(page)}>Try again</button></p>}
    {loading && <p className="quiet-status" role="status">Opening your journal…</p>}
    {!loading && !posts.length && !error && <div className="empty-state"><span className="empty-icon">✳</span><h3>Your next story starts here</h3><p>Save a draft or publish a travel note for the community.</p><Link className="button button-dark" href="/my/posts/new">Create your first story</Link></div>}
    {!loading && posts.length > 0 && <>
      <div className="manage-list">{posts.map((post) => <article className="manage-row" key={post._id}><div className="manage-thumb">{post.images?.[0]?.imageUrl ? <Image src={post.images[0].imageUrl} width={320} height={240} unoptimized alt="" /> : <span>{post.title.slice(0, 1)}</span>}</div><div className="manage-info"><div className="manage-meta"><span className={post.status === "published" ? "status-pill status-live" : "status-pill status-draft"}>{post.status === "published" ? "Published" : "Draft"}</span><time dateTime={post.updatedAt ?? post.createdAt}>Updated {new Date(post.updatedAt ?? post.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</time></div><h2>{post.title || "Untitled story"}</h2><p>{(post.tags ?? []).map((tag) => `#${tag}`).join(" · ") || "No tags yet"}</p></div><div className="manage-stats"><span>♡ {post.likeCount ?? 0}</span><span>◌ {post.commentCount ?? 0}</span></div><div className="manage-actions">{post.status === "published" && <Link href={`/community/${post._id}`}>View</Link>}<Link href={`/my/posts/${post._id}/edit`}>Edit</Link><button type="button" onClick={() => void remove(post)}>Delete</button></div></article>)}</div>
      {totalPages > 1 && <nav className="pagination" aria-label="Your story pages"><button className="button button-light" disabled={page <= 1 || loading} onClick={() => void load(page - 1)}>← Previous</button><span>Page {page} of {totalPages}</span><button className="button button-light" disabled={page >= totalPages || loading} onClick={() => void load(page + 1)}>Next →</button></nav>}
    </>}
  </main>;
}
