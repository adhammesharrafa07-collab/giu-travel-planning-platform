import { demoMode } from "@/lib/api";
import type { Page, Post, User } from "@/lib/types";
import { demoAuthors, demoPosts } from "./fixtures";

const emptyPage: Page<Post> = { items: [], pagination: { page: 1, limit: 12, total: 0, totalPages: 1 } };

function apiOrigin(): string {
  return (process.env.BACKEND_API_ORIGIN ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:3001/api").replace(/\/$/, "");
}

export async function loadCommunityPosts(): Promise<Page<Post>> {
  if (demoMode) return { ...emptyPage, items: demoPosts.filter((post) => post.status === "published"), pagination: { page: 1, limit: 12, total: demoPosts.length, totalPages: 1 } };
  try {
    const response = await fetch(apiOrigin() + "/posts?page=1&limit=12&sort=newest", { next: { revalidate: 60 } });
    return response.ok ? await response.json() as Page<Post> : emptyPage;
  } catch { return emptyPage; }
}

export async function loadCommunityPost(id: string): Promise<Post | null> {
  if (demoMode) return demoPosts.find((post) => post._id === id && post.status === "published") ?? null;
  try {
    const response = await fetch(apiOrigin() + "/posts/" + encodeURIComponent(id), { next: { revalidate: 60 } });
    return response.ok ? await response.json() as Post : null;
  } catch { return null; }
}

export type CommunityAuthorPage = { author: User; posts: Page<Post> };

export async function loadCommunityAuthor(id: string, page = 1, limit = 12): Promise<CommunityAuthorPage | null> {
  if (demoMode) {
    const author = demoAuthors.find((item) => item.id === id);
    if (!author) return null;
    const posts = demoPosts.filter((post) => post.status === "published" && (typeof post.authorId === "string" ? post.authorId : post.authorId.id) === id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const start = (page - 1) * limit;
    return { author, posts: { items: posts.slice(start, start + limit), pagination: { page, limit, total: posts.length, totalPages: Math.max(1, Math.ceil(posts.length / limit)) } } };
  }
  try {
    const response = await fetch(apiOrigin() + "/authors/" + encodeURIComponent(id) + "?page=" + page + "&limit=" + limit, { next: { revalidate: 60 } });
    return response.ok ? await response.json() as CommunityAuthorPage : null;
  } catch { return null; }
}

export async function loadCommunityPostById(id: string): Promise<Post | null> { return loadCommunityPost(id); }
