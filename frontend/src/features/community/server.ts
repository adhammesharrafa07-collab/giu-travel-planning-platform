import { demoMode } from "@/lib/api";
import type { Page, Post, User } from "@/lib/types";
import { demoAuthors, demoPosts } from "./fixtures";
import { publicTripsForAuthor } from "@/features/itineraries/fixtures";

const COMMUNITY_PAGE_SIZE = 10;
const emptyPage: Page<Post> = { items: [], pagination: { page: 1, limit: COMMUNITY_PAGE_SIZE, total: 0, totalPages: 1 } };

function apiOrigin(): string {
  return (process.env.BACKEND_API_ORIGIN ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:3001/api").replace(/\/$/, "");
}

function publicOptions(revision?: string): RequestInit {
  return revision ? { next: { revalidate: 60 }, headers: { "X-Public-Revision": revision } } : { cache: "no-store" };
}

export async function loadCommunityPosts(): Promise<Page<Post>> {
  if (demoMode) {
    const posts = demoPosts.filter((post) => post.status === "published")
      .sort((a, b) => ((b.likeCount ?? 0) + (b.commentCount ?? 0)) - ((a.likeCount ?? 0) + (a.commentCount ?? 0)) || b.createdAt.localeCompare(a.createdAt));
    return { ...emptyPage, items: posts.slice(0, COMMUNITY_PAGE_SIZE), pagination: { page: 1, limit: COMMUNITY_PAGE_SIZE, total: posts.length, totalPages: Math.max(1, Math.ceil(posts.length / COMMUNITY_PAGE_SIZE)) } };
  }
  try {
    const response = await fetch(apiOrigin() + `/posts?page=1&limit=${COMMUNITY_PAGE_SIZE}&sort=popular`, { cache: "no-store" });
    return response.ok ? await response.json() as Page<Post> : emptyPage;
  } catch { return emptyPage; }
}

export async function loadCommunityPost(id: string, revision?: string): Promise<Post | null> {
  if (demoMode) return demoPosts.find((post) => post._id === id && post.status === "published") ?? null;
  try {
    const response = await fetch(apiOrigin() + "/posts/" + encodeURIComponent(id), publicOptions(revision));
    return response.ok ? await response.json() as Post : null;
  } catch { return null; }
}

export type PublicItinerarySummary = { _id: string; title: string; countryCode?: string; countryCodes?: string[]; startDate: string; days?: unknown[]; dayCount?: number };
export type CommunityAuthorPage = { author: User; posts: Page<Post>; publicItineraries: PublicItinerarySummary[] };

export async function loadCommunityAuthor(id: string, page = 1, limit = COMMUNITY_PAGE_SIZE, revision?: string): Promise<CommunityAuthorPage | null> {
  if (demoMode) {
    const author = demoAuthors.find((item) => item.id === id);
    if (!author) return null;
    const posts = demoPosts.filter((post) => post.status === "published" && (typeof post.authorId === "string" ? post.authorId : post.authorId.id) === id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const start = (page - 1) * limit;
    return { author, publicItineraries: publicTripsForAuthor(id), posts: { items: posts.slice(start, start + limit), pagination: { page, limit, total: posts.length, totalPages: Math.max(1, Math.ceil(posts.length / limit)) } } };
  }
  try {
    const response = await fetch(apiOrigin() + "/authors/" + encodeURIComponent(id) + "?page=" + page + "&limit=" + limit, publicOptions(revision));
    return response.ok ? await response.json() as CommunityAuthorPage : null;
  } catch { return null; }
}

export async function loadCommunityPostById(id: string): Promise<Post | null> { return loadCommunityPost(id); }
