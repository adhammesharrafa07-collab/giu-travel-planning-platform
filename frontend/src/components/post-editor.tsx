"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { api, getCurrentUser } from "@/features/community/api";
import type { Page, Post, PostImage } from "@/lib/types";
import { itineraries } from "@/features/itineraries/api";
import type { Trip } from "@/features/itineraries/model";

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_IMAGES = 5;
const MAX_TAGS = 5;
type SaveResult = Post & { _id: string };

export function PostEditor({ postId }: { postId?: string }) {
  const router = useRouter(); const fileRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(""); const [content, setContent] = useState(""); const [tagsText, setTagsText] = useState("");
  const [status, setStatus] = useState<"draft" | "published">("draft"); const [images, setImages] = useState<PostImage[]>([]); const [files, setFiles] = useState<File[]>([]);
  const [itineraryId, setItineraryId] = useState(""); const [publicTrips, setPublicTrips] = useState<Trip[]>([]);
  const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(!!postId); const [error, setError] = useState(""); const [success, setSuccess] = useState("");
  const tags = tagsText.split(",").map((tag) => tag.trim().replace(/^#/, "").toLowerCase()).filter(Boolean);

  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        await getCurrentUser();
        try {
          const trips = await itineraries.list(1);
          if (alive) setPublicTrips(trips.results.filter((trip) => trip.visibility === "public"));
        } catch { /* Keep story editing available if itinerary lookup fails. */ }
        if (!postId) return;
        const result = await api<Page<Post>>("/posts/mine?page=1&limit=100");
        const post = result.items.find((item) => item._id === postId);
        if (!post) { router.replace("/my/posts"); return; }
        if (alive) {
          const linked = post.itineraryId;
          setItineraryId(typeof linked === "string" ? linked : linked?._id ?? "");
          setTitle(post.title); setContent(post.content); setTagsText((post.tags ?? []).join(", ")); setStatus(post.status); setImages(post.images ?? []);
        }
      } catch (cause) { if ((cause as { status?: number }).status === 401) router.replace(`/login?returnTo=${encodeURIComponent(postId ? `/my/posts/${postId}/edit` : "/my/posts/new")}`); else setError(cause instanceof Error ? cause.message : "Could not load the editor."); }
      finally { if (alive) setLoading(false); }
    }
    void load(); return () => { alive = false; };
  }, [postId, router]);

  function selectFiles(list: FileList | null) {
    if (!list) return;
    setError("");
    const chosen = Array.from(list);
    const bad = chosen.find((file) => !["image/jpeg", "image/png"].includes(file.type) || file.size > MAX_BYTES);
    if (bad) { setError(`${bad.name}: choose a JPG or PNG image up to 5 MB.`); if (fileRef.current) fileRef.current.value = ""; return; }
    if (images.length + files.length + chosen.length > MAX_IMAGES) { setError("A story can have up to five images."); if (fileRef.current) fileRef.current.value = ""; return; }
    setFiles((current) => [...current, ...chosen]); if (fileRef.current) fileRef.current.value = "";
  }
  async function removeImage(image: PostImage) {
    if (!postId || !image.publicId || !window.confirm("Remove this image from the story?")) return;
    setBusy(true); setError("");
    try { await api(`/posts/${postId}/images`, { method: "DELETE", body: JSON.stringify({ publicId: image.publicId }) }); setImages((current) => current.filter((item) => item.publicId !== image.publicId)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not remove the image."); }
    finally { setBusy(false); }
  }
  async function submit(event: FormEvent<HTMLFormElement> | undefined, nextStatus: "draft" | "published") {
    event?.preventDefault(); setBusy(true); setError(""); setSuccess("");
    const normalizedTags = [...new Set(tags)];
    if (!title.trim() || title.trim().length > 200) { setError("Add a title between 1 and 200 characters."); setBusy(false); return; }
    if (!content.trim() || content.trim().length > 10000) { setError("Add story text between 1 and 10,000 characters."); setBusy(false); return; }
    if (normalizedTags.length > MAX_TAGS || normalizedTags.some((tag) => tag.length > 30)) { setError("Use up to five tags, each 30 characters or fewer."); setBusy(false); return; }
    try {
      const payload = { title: title.trim(), content: content.trim(), tags: normalizedTags, status: nextStatus,
        itineraryId: postId ? (itineraryId || null) : (itineraryId || undefined) };
      const saved = postId
        ? await api<SaveResult>(`/posts/${postId}`, { method: "PATCH", body: JSON.stringify(payload) })
        : await api<SaveResult>("/posts", { method: "POST", body: JSON.stringify(payload) });
      const id = saved._id;
      if (files.length) {
        let latest: { post?: Post } | undefined;
        for (const file of files) { const data = new FormData(); data.append("image", file); latest = await api<{ post?: Post }>(`/posts/${id}/images`, { method: "POST", body: data }); }
        if (latest?.post?.images) setImages(latest.post.images);
      }
      setFiles([]); setStatus(nextStatus); setSuccess(nextStatus === "published" ? "Your story is published." : "Draft saved.");
      if (nextStatus === "published") { router.push(`/community/${id}`); router.refresh(); }
      else if (!postId) router.replace(`/my/posts/${id}/edit`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save your story."); }
    finally { setBusy(false); }
  }

  if (loading) return <main className="page-wrap"><p className="quiet-status">Loading your story…</p></main>;
  return <main className="page-wrap editor-page"><Link href="/my/posts" className="back-link">← Your stories</Link><header className="editor-heading"><div><p className="eyebrow">{postId ? "Keep shaping it" : "A note from the road"}</p><h1>{postId ? "Edit your story." : "Tell us where you went."}</h1><p>Make it useful, make it yours, and let the next traveler find it.</p></div>{postId && <span className={status === "published" ? "status-pill status-live" : "status-pill status-draft"}>{status === "published" ? "Published" : "Draft"}</span>}</header>
    <form className="editor-layout" onSubmit={(event) => submit(event, status)}>
      <div className="editor-main"><label className="editor-label">Story title<input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} required placeholder="A rainy afternoon in Kyoto" /><small>{title.length}/200</small></label><label className="editor-label">Your story<textarea className="story-editor-textarea" value={content} onChange={(event) => setContent(event.target.value)} maxLength={10000} required placeholder="Start with the detail you still remember…" rows={18} /><small>{content.length.toLocaleString()}/10,000</small></label>
        <section className="image-editor"><div className="editor-subhead"><div><h2>Photos from the trip</h2><p>Add a little atmosphere to the story.</p></div><span>{images.length + files.length}/{MAX_IMAGES}</span></div><div className="image-thumbs">{images.map((image) => <figure key={image.publicId ?? image.imageUrl}><Image src={image.imageUrl} width={320} height={320} unoptimized alt="Uploaded story" />{image.publicId && <button type="button" aria-label="Remove image" onClick={() => removeImage(image)} disabled={busy}>×</button>}</figure>)}{files.map((file, index) => <figure className="new-image" key={`${file.name}-${index}`}><Image src={URL.createObjectURL(file)} width={320} height={320} unoptimized alt="Selected for upload" /><button type="button" aria-label={`Remove ${file.name}`} onClick={() => setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))}>×</button></figure>)}<button type="button" className="add-photo" onClick={() => fileRef.current?.click()} disabled={images.length + files.length >= MAX_IMAGES}><span>＋</span><b>Add a photo</b><small>JPG or PNG · max 5 MB</small></button></div><input ref={fileRef} className="sr-only" type="file" accept="image/jpeg,image/png" multiple onChange={(event) => selectFiles(event.target.files)} /></section>
      </div>
      <aside className="editor-sidebar"><section className="editor-sidecard"><p className="eyebrow">Before you share</p><label className="editor-label">Tags<input value={tagsText} onChange={(event) => setTagsText(event.target.value)} placeholder="food, coastal, weekend" aria-describedby="tag-help" /></label><small id="tag-help">Comma separate up to five tags. Each tag can be 30 characters.</small><div className="tag-preview">{[...new Set(tags)].slice(0, 5).map((tag) => <span key={tag}>#{tag}</span>)}</div><label className="editor-label">Attach a public itinerary<select value={itineraryId} onChange={(event) => setItineraryId(event.target.value)}><option value="">No itinerary attached</option>{publicTrips.map((trip) => <option key={trip._id} value={trip._id}>{trip.title} · {trip.startDate}</option>)}</select></label><small>Only itineraries you have made public can be attached.</small></section><section className="editor-sidecard helpful-card"><span className="helpful-icon">✳</span><h3>A note to future travelers</h3><p>Specific details help most: when you went, what surprised you, and what you’d tell a friend.</p><ul><li>Keep places and people in context</li><li>Share useful tips, not private details</li><li>Drafts stay private until published</li></ul></section><div className="editor-actions"><button type="button" className="button button-light button-wide" disabled={busy} onClick={() => { void submit(undefined, "draft"); }}>Save draft</button><button type="button" className="button button-dark button-wide" disabled={busy} onClick={() => { void submit(undefined, "published"); }}>{busy ? "Saving…" : "Publish story ↗"}</button><p>By publishing, you agree to our community guidelines.</p></div></aside>
    </form>{error && <p className="notice notice-error editor-notice" role="alert">{error}</p>}{success && <p className="notice notice-success editor-notice" role="status">{success}</p>}
  </main>;
}
