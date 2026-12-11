"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import Image from "next/image";
import { api, getComments, getCurrentUser, getPost, getPostLike } from "@/features/community/api";
import type { Comment, Page, Post, User } from "@/lib/types";
import { authorOf, idOf } from "@/lib/types";
import { ReportDialog } from "@/components/report-dialog";
import { demoMode } from "@/lib/api";
import { loginHref } from "@/lib/auth";

export function PostDetail({ initialPost, loadFromClient = false }: { initialPost: Post; loadFromClient?: boolean }) {
  const [post, setPost] = useState(initialPost);
  const [postLoaded, setPostLoaded] = useState(!(loadFromClient || demoMode));
  const [postMissing, setPostMissing] = useState(false);
  const [comments, setComments] = useState<Page<Comment> | null>(null);
  const [user, setUser] = useState<User | null>(null);
  // Until the session check finishes, signed-in readers must not be sent to the login page by a quick click.
  const [sessionChecked, setSessionChecked] = useState(false);
  const [commentPage, setCommentPage] = useState(1);
  const [commentText, setCommentText] = useState("");
  const [liked, setLiked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState("");

  async function refreshComments(page = commentPage) {
    setComments(await getComments(post._id, page));
  }
  useEffect(() => {
    let active = true;
    async function load() {
      let currentPost = initialPost;
      if (loadFromClient || demoMode) {
        try { currentPost = await getPost(initialPost._id); }
        catch (cause) {
          if (active) { setPostMissing(true); setPostLoaded(true); setError(cause instanceof Error ? cause.message : "Story not found."); }
          return;
        }
      }
      if (!active) return;
      setPost(currentPost); setPostLoaded(true);
      const currentUser = await getCurrentUser().catch(() => null);
      if (active) { setUser(currentUser); setSessionChecked(true); }
      // Drafts and hidden stories (visible only to their author and admins) take no likes or comments.
      if (currentPost.status !== "published" || currentPost.isHidden) return;
      if (currentUser) {
        try { setLiked(await getPostLike(currentPost._id)); }
        catch (cause) { if (active && (cause as { status?: number }).status !== 401) setError("Your like status could not be loaded."); }
      }
      try { const result = await getComments(currentPost._id); if (active) setComments(result); }
      catch { if (active) setError("Comments could not be loaded."); }
    }
    void load();
    return () => { active = false; };
  }, [initialPost, loadFromClient]);

  useEffect(() => {
    const key = `community-comment-draft:${post._id}`;
    const savedDraft = sessionStorage.getItem(key);
    if (savedDraft) {
      setCommentText(savedDraft);
      sessionStorage.removeItem(key);
    }
  }, [post._id]);

  function loginLink(action: "like" | "comment") {
    const query = new URLSearchParams({ communityAction: action });
    const anchor = action === "comment" ? "#new-comment" : "";
    return loginHref(`/community/${encodeURIComponent(post._id)}?${query}${anchor}`);
  }
  async function toggleLike() {
    if (!user) { window.location.assign(loginLink("like")); return; }
    setBusy(true); setError("");
    try {
      const result = await api<{ message: string; likeCount?: number }>(`/posts/${post._id}/like`, { method: liked ? "DELETE" : "POST" });
      setLiked(!liked);
      if (typeof result.likeCount === "number") setPost((value) => ({ ...value, likeCount: result.likeCount }));
      else setPost((value) => ({ ...value, likeCount: Math.max(0, (value.likeCount ?? 0) + (liked ? -1 : 1)) }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Your like could not be saved."); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    if (!user) return;
    const url = new URL(window.location.href);
    const action = url.searchParams.get("communityAction");
    if (!action) return;
    url.searchParams.delete("communityAction");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    const target = action === "like" ? "like-story" : action === "comment" ? "new-comment" : null;
    if (target) window.setTimeout(() => document.getElementById(target)?.focus(), 0);
  }, [user]);
  async function addComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) { window.location.assign(loginLink("comment")); return; }
    const content = commentText.trim(); if (!content || content.length > 500) return;
    setBusy(true); setError("");
    try {
      await api(`/posts/${post._id}/comments`, { method: "POST", body: JSON.stringify({ content }) });
      setCommentText(""); await refreshComments(1); setCommentPage(1);
      setPost((value) => ({ ...value, commentCount: (value.commentCount ?? 0) + 1 }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Your comment could not be posted."); }
    finally { setBusy(false); }
  }
  async function saveEdit(comment: Comment) {
    const content = editText.trim(); if (!content || content.length > 500) return;
    setBusy(true);
    try {
      await api(`/comments/${comment._id}`, { method: "PATCH", body: JSON.stringify({ content }) });
      setEditing(null); await refreshComments();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update the comment."); }
    finally { setBusy(false); }
  }
  async function deleteComment(comment: Comment) {
    if (!window.confirm("Delete this comment? This cannot be undone.")) return;
    setBusy(true);
    try { await api(`/comments/${comment._id}`, { method: "DELETE" }); await refreshComments(); setPost((value) => ({ ...value, commentCount: Math.max(0, (value.commentCount ?? 1) - 1) })); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not delete the comment."); }
    finally { setBusy(false); }
  }

  if (!postLoaded) return <main className="page-wrap"><p className="quiet-status" role="status">Opening your story…</p></main>;
  if (postMissing) return <main className="page-wrap not-found"><Link href="/community" className="back-link">← Back to stories</Link><h1>Story not available.</h1><p className="notice notice-error" role="alert">{error}</p></main>;

  const author = authorOf(post.authorId);
  const authorId = idOf(post.authorId);
  const commentTotal = comments?.pagination.total ?? post.commentCount ?? 0;
  const isPublic = post.status === "published" && !post.isHidden;
  const privateNotice = post.status === "draft"
    ? "This story is a draft. Only you can see it until you publish it."
    : "A moderator hid this story. Only you and the administrators can see it.";
  return <main className="page-wrap detail-wrap">
    <Link href="/community" className="back-link">← Back to stories</Link>
    <article className="story-article">
      <header className="story-header">
        <div className="story-tags">{post.tags?.map((tag) => <Link key={tag} href={`/community?tag=${encodeURIComponent(tag)}`}>#{tag}</Link>)}</div>
        <h1>{post.title}</h1>
        <div className="story-byline"><Link href={authorId ? `/authors/${authorId}` : "#"} className="author-link"><span className="avatar avatar-large">{author?.name?.slice(0, 1) ?? "T"}</span><span><b>{author?.name ?? "Former traveler"}</b><small>Traveler · {new Date(post.createdAt).toLocaleDateString("en-US", { timeZone: "UTC",  month: "long", day: "numeric", year: "numeric" })}</small></span></Link>{isPublic && <ReportDialog targetType="post" targetId={post._id} label="Report story" />}</div>
      </header>
      {!isPublic && <p className="notice" role="status">{privateNotice}</p>}
      {post.images?.[0] && <figure className="story-cover"><Image src={post.images[0].imageUrl} width={1600} height={1000} unoptimized alt={`${post.title} travel photo`} /></figure>}
      <div className="story-body">{post.content.split(/\n{2,}/).map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div>
      {post.images?.length > 1 && <div className="story-gallery">{post.images.slice(1).map((image) => <Image key={image.publicId ?? image.imageUrl} src={image.imageUrl} width={800} height={600} unoptimized alt={`${post.title} travel photo`} />)}</div>}
      {isPublic && <div className="story-reaction-bar" id="story-reactions"><button id="like-story" type="button" className={liked ? "reaction-button liked" : "reaction-button"} onClick={toggleLike} disabled={busy || !sessionChecked} aria-pressed={liked}>♡ <span>{liked ? "Liked" : "Like this story"}</span> <b>{post.likeCount ?? 0}</b></button><span>◌ {commentTotal} {commentTotal === 1 ? "comment" : "comments"}</span></div>}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
    </article>
    {isPublic && <section className="comments-panel" aria-labelledby="comments-title">
      <div className="comments-heading"><div><p className="eyebrow">Join the conversation</p><h2 id="comments-title">Notes from the road <span>{commentTotal}</span></h2></div></div>
      <form className="comment-compose" onSubmit={addComment}><div className="avatar">{user?.name?.slice(0, 1) ?? "✳"}</div><label className="sr-only" htmlFor="new-comment">Write a comment</label><textarea id="new-comment" value={commentText} onChange={(event) => setCommentText(event.target.value)} maxLength={500} placeholder={user ? "Add a helpful note or a question…" : "Sign in to leave a note…"} /><div className="compose-bottom"><span>{commentText.length}/500</span>{user ? <button className="button button-dark" disabled={busy || !commentText.trim()}>Post note</button> : <Link className="button button-dark" href={loginLink("comment")} onClick={() => { if (commentText.trim()) sessionStorage.setItem(`community-comment-draft:${post._id}`, commentText); }}>Sign in to comment</Link>}</div></form>
      <div className="comment-list" aria-live="polite">{comments?.items.map((comment) => {
        const commentAuthor = authorOf(comment.authorId);
        const isOwner = !!user && idOf(comment.authorId) === user.id;
        return <article className="comment-item" key={comment._id}><div className="avatar">{commentAuthor?.name?.slice(0, 1) ?? "T"}</div><div className="comment-main"><div className="comment-meta"><b>{commentAuthor?.name ?? "Former traveler"}</b><time dateTime={comment.createdAt}>{new Date(comment.createdAt).toLocaleDateString("en-US", { timeZone: "UTC",  month: "short", day: "numeric" })}</time>{isOwner && <div className="comment-actions">{editing === comment._id ? <><button type="button" onClick={() => saveEdit(comment)} disabled={busy}>Save</button><button type="button" onClick={() => setEditing(null)}>Cancel</button></> : <><button type="button" onClick={() => { setEditing(comment._id); setEditText(comment.content); }}>Edit</button><button type="button" onClick={() => deleteComment(comment)}>Delete</button></>}</div>}<ReportDialog targetType="comment" targetId={comment._id} label="Report" /></div>{editing === comment._id ? <><textarea className="comment-edit" maxLength={500} value={editText} onChange={(event) => setEditText(event.target.value)} /><small>{editText.length}/500</small></> : <p>{comment.content}</p>}</div></article>;
      })}</div>
      {!comments?.items.length && comments && <div className="empty-comments"><span>✳</span><p>No notes yet. Leave the first one.</p></div>}
      {comments && comments.pagination.totalPages > 1 && <nav className="pagination"><button className="button button-light" disabled={commentPage <= 1} onClick={async () => { const next = commentPage - 1; setCommentPage(next); await refreshComments(next); }}>← Older</button><span>Page {commentPage} of {comments.pagination.totalPages}</span><button className="button button-light" disabled={commentPage >= comments.pagination.totalPages} onClick={async () => { const next = commentPage + 1; setCommentPage(next); await refreshComments(next); }}>Newer →</button></nav>}
    </section>}
  </main>;
}
