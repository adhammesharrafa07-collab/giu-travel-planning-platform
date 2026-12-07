import { api as platformApi, demoMode, type CurrentUser } from "@/lib/api";
import type { Comment, Page, Post, PostImage, User } from "@/lib/types";
import { demoComments as commentFixtures, demoPosts as postFixtures } from "./fixtures";

export class CommunityApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "CommunityApiError";
  }
}

let demoPosts = postFixtures.map((post) => ({ ...post, tags: [...post.tags], images: [...post.images] }));
let demoComments = commentFixtures.map((comment) => ({ ...comment }));
const demoLikes = new Set<string>();
const demoReports = new Set<string>();
const likeDeltas = new Map<string, number>();
const commentDeltas = new Map<string, number>();
const originalLikeCounts = new Map(postFixtures.map((post) => [post._id, post.likeCount ?? 0]));
const originalCommentCounts = new Map(postFixtures.map((post) => [post._id, post.commentCount ?? 0]));

type PersistedDemoState = {
  posts: Post[];
  comments: Comment[];
  likes: string[];
  reports: string[];
  likeDeltas: [string, number][];
  commentDeltas: [string, number][];
  originalLikeCounts: [string, number][];
  originalCommentCounts: [string, number][];
};

let demoDatabase: IDBDatabase | undefined;
let demoHydration: Promise<void> | undefined;

function openDemoDatabase(): Promise<IDBDatabase> {
  if (demoDatabase) return Promise.resolve(demoDatabase);
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("wayfinder-community-demo", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("state");
    request.onsuccess = () => { demoDatabase = request.result; resolve(request.result); };
    request.onerror = () => reject(request.error ?? new Error("Could not open local community storage."));
    request.onblocked = () => reject(new Error("Local community storage is blocked by another tab."));
  });
}

async function ensureDemoData(): Promise<void> {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") return;
  if (!demoHydration) {
    demoHydration = (async () => {
      const db = await openDemoDatabase();
      const state = await new Promise<PersistedDemoState | undefined>((resolve, reject) => {
        const request = db.transaction("state", "readonly").objectStore("state").get("community");
        request.onsuccess = () => resolve(request.result as PersistedDemoState | undefined);
        request.onerror = () => reject(request.error ?? new Error("Could not read local community storage."));
      });
      if (!state || !Array.isArray(state.posts) || !Array.isArray(state.comments)) return;
      demoPosts = state.posts;
      demoComments = state.comments;
      demoLikes.clear(); state.likes?.forEach((value) => demoLikes.add(value));
      demoReports.clear(); state.reports?.forEach((value) => demoReports.add(value));
      likeDeltas.clear(); state.likeDeltas?.forEach(([key, value]) => likeDeltas.set(key, value));
      commentDeltas.clear(); state.commentDeltas?.forEach(([key, value]) => commentDeltas.set(key, value));
      originalLikeCounts.clear(); state.originalLikeCounts?.forEach(([key, value]) => originalLikeCounts.set(key, value));
      originalCommentCounts.clear(); state.originalCommentCounts?.forEach(([key, value]) => originalCommentCounts.set(key, value));
    })().catch((error) => {
      demoHydration = undefined;
      throw new CommunityApiError(error instanceof Error ? error.message : "Could not load demo community data.", 500);
    });
  }
  await demoHydration;
}

async function persistDemoData(): Promise<void> {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") return;
  const db = await openDemoDatabase();
  const state: PersistedDemoState = {
    posts: demoPosts, comments: demoComments, likes: [...demoLikes], reports: [...demoReports],
    likeDeltas: [...likeDeltas], commentDeltas: [...commentDeltas],
    originalLikeCounts: [...originalLikeCounts], originalCommentCounts: [...originalCommentCounts],
  };
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction("state", "readwrite");
    transaction.objectStore("state").put(state, "community");
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not save demo community data."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Saving demo community data was aborted."));
  });
}

function fileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read the selected image."));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the selected image."));
    reader.readAsDataURL(file);
  });
}

function idOfUser(user: CurrentUser): string {
  return user.id ?? (user as CurrentUser & { _id?: string })._id ?? "";
}

function asUser(user: CurrentUser): User {
  return { id: idOfUser(user), name: user.name, email: user.email, role: user.role, status: user.status, createdAt: (user as CurrentUser & { createdAt?: string }).createdAt };
}

export async function getCurrentUser(): Promise<User> {
  if (demoMode) return currentDemoUser();
  const result = await request<{ user?: User } & User>("/auth/me");
  return result.user ?? result;
}

function errorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object" || !("message" in payload)) return fallback;
  const message = (payload as { message?: string | string[] }).message;
  return Array.isArray(message) ? message.join(" · ") : message || fallback;
}

async function request<T>(path: string, init: RequestInit = {}, canRefresh = true): Promise<T> {
  const base = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:3001/api").replace(/\/$/, "");
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has("content-type")) headers.set("content-type", "application/json");
  const response = await fetch(base + path, { ...init, headers, credentials: "include", cache: "no-store" });
  if (response.status === 401 && canRefresh && !path.startsWith("/auth/")) {
    const refreshed = await fetch(base + "/auth/refresh", { method: "POST", credentials: "include", cache: "no-store" });
    if (refreshed.ok) return request<T>(path, init, false);
  }
  const payload = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw new CommunityApiError(errorMessage(payload, "Request failed (" + response.status + ")."), response.status);
  return payload as T;
}

function bodyOf(init: RequestInit): Record<string, unknown> {
  if (typeof init.body !== "string") return {};
  try { return JSON.parse(init.body) as Record<string, unknown>; } catch { return {}; }
}

function pageOf<T>(items: T[], page: number, limit: number): Page<T> {
  const start = (page - 1) * limit;
  return { items: items.slice(start, start + limit), pagination: { page, limit, total: items.length, totalPages: Math.max(1, Math.ceil(items.length / limit)) } };
}

async function currentDemoUser(): Promise<User> {
  try { return asUser(await platformApi.currentUser()); }
  catch (error) { throw new CommunityApiError(error instanceof Error ? error.message : "Sign in to continue.", 401); }
}

function findDemoPost(id: string): Post {
  const post = demoPosts.find((item) => item._id === id);
  if (!post) throw new CommunityApiError("Story not found.", 404);
  return post;
}

function likeKey(postId: string, userId: string): string { return postId + ":" + userId; }

function updateEngagement(postId: string): void {
  const post = demoPosts.find((item) => item._id === postId);
  if (!post) return;
  post.likeCount = (originalLikeCounts.get(postId) ?? 0) + (likeDeltas.get(postId) ?? 0);
  post.commentCount = (originalCommentCounts.get(postId) ?? 0) + (commentDeltas.get(postId) ?? 0);
}

async function demoRequest(path: string, init: RequestInit): Promise<unknown> {
  const url = new URL(path, "http://community.local");
  const method = (init.method ?? "GET").toUpperCase();
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const body = bodyOf(init);
  const page = Math.max(1, Number(url.searchParams.get("page") ?? 1));
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 12)));

  if (parts[0] === "posts" && parts.length === 1 && method === "GET") {
    const q = (url.searchParams.get("q") ?? "").trim().toLocaleLowerCase();
    const tag = (url.searchParams.get("tag") ?? "").trim().toLocaleLowerCase();
    let matches = demoPosts.filter((post) => post.status === "published" && (!tag || post.tags.includes(tag)));
    if (q) matches = matches.filter((post) => [post.title, post.content, post.tags.join(" "), typeof post.authorId === "object" ? post.authorId.name : ""].join(" ").toLocaleLowerCase().includes(q));
    matches.sort(url.searchParams.get("sort") === "popular" ? (a, b) => ((b.likeCount ?? 0) + (b.commentCount ?? 0)) - ((a.likeCount ?? 0) + (a.commentCount ?? 0)) || b.createdAt.localeCompare(a.createdAt) : (a, b) => b.createdAt.localeCompare(a.createdAt));
    return pageOf(matches, page, limit);
  }

  if (parts[0] === "posts" && parts[1] === "mine" && method === "GET") {
    const user = await currentDemoUser();
    return pageOf(demoPosts.filter((post) => post.authorId && (typeof post.authorId === "string" ? post.authorId : post.authorId.id) === user.id), page, limit);
  }

  if (parts[0] === "authors" && parts[1] && method === "GET") {
    const authorId = parts[1];
    const posts = demoPosts.filter((post) => post.status === "published" && (typeof post.authorId === "string" ? post.authorId : post.authorId.id) === authorId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const author = posts[0] && typeof posts[0].authorId !== "string" ? posts[0].authorId : null;
    if (!author) throw new CommunityApiError("Traveler not found.", 404);
    const start = (page - 1) * limit;
    return { author, posts: { items: posts.slice(start, start + limit), pagination: { page, limit, total: posts.length, totalPages: Math.max(1, Math.ceil(posts.length / limit)) } } };
  }

  if (parts[0] === "posts" && parts.length === 1 && method === "POST") {
    const user = await currentDemoUser();
    const now = new Date().toISOString();
    const post: Post = { _id: "demo-post-" + Date.now(), title: String(body.title ?? ""), content: String(body.content ?? ""), tags: Array.isArray(body.tags) ? body.tags.map(String) : [], status: body.status === "published" ? "published" : "draft", images: [], createdAt: now, updatedAt: now, likeCount: 0, commentCount: 0, authorId: user };
    demoPosts.unshift(post);
    await persistDemoData();
    return post;
  }

  if (parts[0] === "posts" && parts[1] && parts[2] === "like") {
    const postId = parts[1];
    if (findDemoPost(postId).status !== "published") throw new CommunityApiError("Story not found.", 404);
    const user = await currentDemoUser();
    const key = likeKey(postId, user.id);
    if (method === "GET") return { liked: demoLikes.has(key) };
    if (method === "POST") { if (!demoLikes.has(key)) { demoLikes.add(key); likeDeltas.set(postId, (likeDeltas.get(postId) ?? 0) + 1); } updateEngagement(postId); await persistDemoData(); return { message: "Post liked successfully." }; }
    if (method === "DELETE") { if (demoLikes.delete(key)) likeDeltas.set(postId, (likeDeltas.get(postId) ?? 0) - 1); updateEngagement(postId); await persistDemoData(); return { message: "Like removed successfully." }; }
  }

  if (parts[0] === "posts" && parts[1] && parts[2] === "comments") {
    const postId = parts[1];
    if (findDemoPost(postId).status !== "published") throw new CommunityApiError("Story not found.", 404);
    if (method === "GET") return pageOf(demoComments.filter((comment) => comment.postId === postId).sort((a, b) => a.createdAt.localeCompare(b.createdAt)), page, limit);
    if (method === "POST") {
      const user = await currentDemoUser();
      const comment: Comment = { _id: "demo-comment-" + Date.now(), postId, authorId: user, content: String(body.content ?? "").trim(), createdAt: new Date().toISOString() };
      demoComments.push(comment); commentDeltas.set(postId, (commentDeltas.get(postId) ?? 0) + 1); updateEngagement(postId); await persistDemoData(); return comment;
    }
  }

  if (parts[0] === "comments" && parts[1]) {
    const comment = demoComments.find((item) => item._id === parts[1]);
    if (!comment) throw new CommunityApiError("Comment not found.", 404);
    const user = await currentDemoUser();
    if ((typeof comment.authorId === "string" ? comment.authorId : comment.authorId.id) !== user.id) throw new CommunityApiError("You can only change your own comments.", 403);
    if (method === "PATCH") { comment.content = String(body.content ?? "").trim(); comment.updatedAt = new Date().toISOString(); await persistDemoData(); return comment; }
    if (method === "DELETE") { demoComments.splice(demoComments.indexOf(comment), 1); commentDeltas.set(comment.postId, (commentDeltas.get(comment.postId) ?? 0) - 1); updateEngagement(comment.postId); await persistDemoData(); return { message: "Comment deleted successfully." }; }
  }

  if (parts[0] === "posts" && parts[1] && parts[2] === "images") {
    const post = findDemoPost(parts[1]);
    const user = await currentDemoUser();
    const authorId = typeof post.authorId === "string" ? post.authorId : post.authorId.id;
    if (authorId !== user.id) throw new CommunityApiError("You can only change images on your own stories.", 403);
    if (method === "POST" && init.body instanceof FormData) {
      const file = init.body.get("image");
      if (!(file instanceof File)) throw new CommunityApiError("Choose an image first.", 400);
      if (!["image/jpeg", "image/png"].includes(file.type) || file.size > 5 * 1024 * 1024) throw new CommunityApiError("Choose a JPG or PNG image up to 5 MB.", 400);
      if (post.images.length >= 5) throw new CommunityApiError("A story can have at most five images.", 400);
      const image: PostImage = { imageUrl: await fileAsDataUrl(file), publicId: "demo-image-" + Date.now() };
      post.images.push(image); await persistDemoData(); return { message: "Image uploaded successfully.", image, post };
    }
    if (method === "DELETE") { post.images = post.images.filter((image) => image.publicId !== String(body.publicId ?? "")); await persistDemoData(); return { message: "Image removed successfully.", post }; }
  }

  if (parts[0] === "posts" && parts[1] && parts.length === 2) {
    const post = findDemoPost(parts[1]);
    if (method === "GET") {
      if (post.status !== "published") {
        let user: User;
        try { user = await currentDemoUser(); } catch { throw new CommunityApiError("Story not found.", 404); }
        const authorId = typeof post.authorId === "string" ? post.authorId : post.authorId.id;
        if (authorId !== user.id) throw new CommunityApiError("Story not found.", 404);
      }
      return post;
    }
    const user = await currentDemoUser();
    const authorId = typeof post.authorId === "string" ? post.authorId : post.authorId.id;
    if (authorId !== user.id) throw new CommunityApiError("You can only change your own stories.", 403);
    if (method === "PATCH") { Object.assign(post, body, { updatedAt: new Date().toISOString() }); await persistDemoData(); return post; }
    if (method === "DELETE") { demoPosts.splice(demoPosts.indexOf(post), 1); for (let index = demoComments.length - 1; index >= 0; index--) if (demoComments[index]!.postId === post._id) demoComments.splice(index, 1); await persistDemoData(); return { message: "Story deleted successfully." }; }
  }

  if (parts[0] === "reports" && method === "POST") {
    const user = await currentDemoUser();
    const key = [user.id, body.targetType, body.targetId].join(":");
    if (demoReports.has(key)) throw new CommunityApiError("You have already reported this item.", 409);
    demoReports.add(key); await persistDemoData(); return { message: "Report submitted successfully." };
  }

  throw new CommunityApiError("This community action is not available in demo mode.", 404);
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (demoMode) { await ensureDemoData(); return await demoRequest(path, init) as T; }
  return request<T>(path, init);
}

export function queryString(values: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== "") params.set(key, String(value));
  return params.toString();
}

export async function getPosts(params = ""): Promise<Page<Post>> { return api<Page<Post>>("/posts" + (params ? "?" + params : "")); }
export async function getPost(id: string): Promise<Post> { return api<Post>("/posts/" + encodeURIComponent(id)); }
export async function getComments(id: string, page = 1): Promise<Page<Comment>> { return api<Page<Comment>>("/posts/" + encodeURIComponent(id) + "/comments?page=" + page + "&limit=20"); }
export async function getPostLike(id: string): Promise<boolean> { const result = await api<{ liked: boolean }>("/posts/" + encodeURIComponent(id) + "/like"); return result.liked; }
