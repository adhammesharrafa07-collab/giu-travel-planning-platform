import { api, ApiRequestError, demoMode } from "@/lib/api";
import { fetchWithSession } from "@/lib/session-fetch";
import { preview } from "./fixtures";
import type { Filters, Group, Result, Summary, Trip } from "./model";
import type { Hotel, Page } from "@/lib/hotels";

const base = (process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:3001/api").replace(/\/$/, "");
type Query = Record<string, string | number>;
export const query = (params: Query) => new URLSearchParams(
  Object.entries(params).filter(([, value]) => value !== "").map(([key, value]) => [key, String(value)]),
);
const root = "/itineraries";
const demoFavoriteItineraryIds = new Set<string>();
export const tripPath = (id: string) => root + "/" + encodeURIComponent(id);
export type Mutation = { method: "POST" | "PATCH" | "DELETE"; path: string; body?: object };
export async function request<T>(path: string, method = "GET", body?: object): Promise<T> {
  const multipart = body instanceof FormData;
  const response = await fetchWithSession(base, path, {
    method, credentials: "include", cache: "no-store",
    ...(multipart ? { body } : body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  }).catch(() => { throw new Error("Could not connect to the itinerary service. Try again."); });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message = data?.message;
    throw new ApiRequestError(Array.isArray(message) ? message.join(" · ") : message || `Request failed (${response.status}).`, response.status);
  }
  return data as T;
}
async function traveler() {
  const user = await api.currentUser();
  if (user.role !== "tourist" || user.mustChangePassword || !user.id) {
    throw new ApiRequestError("Use an active traveler account to manage itineraries.", 403);
  }
  return user;
}

export const itineraries = {
  traveler,
  async favoriteList(page = 1): Promise<Result> {
    if (demoMode) {
      const result = await preview.list(1, null);
      const results = result.results.filter((trip) => demoFavoriteItineraryIds.has(trip._id));
      return { ...result, results, pagination: { page, totalPages: results.length ? 1 : 0 } };
    }
    const result = await request<{ items: Trip[]; pagination: { page: number; totalPages: number } }>(`/users/me/favorites/itineraries?page=${page}&limit=10`);
    return { results: result.items, pagination: result.pagination };
  },
  async setFavorite(id: string, favorited: boolean) {
    if (demoMode) {
      const publicTrips = await preview.list(1, null);
      if (favorited && !publicTrips.results.some((trip) => trip._id === id)) throw new Error("Only a public itinerary can be saved.");
      if (favorited) demoFavoriteItineraryIds.add(id);
      else demoFavoriteItineraryIds.delete(id);
      return { itineraryId: id, favorited };
    }
    return request(`/users/me/favorites/itineraries/${encodeURIComponent(id)}`, favorited ? "POST" : "DELETE");
  },
  async pdf(id: string): Promise<Blob> {
    if (demoMode) throw new Error("PDF download is not available in demo mode. Use Print and choose Save as PDF.");
    const response = await fetchWithSession(base, tripPath(id) + "/pdf", {
      credentials: "include", cache: "no-store",
    }).catch(() => { throw new Error("Could not connect to the itinerary service. Try again."); });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new ApiRequestError(Array.isArray(data?.message) ? data.message.join(" · ") : data?.message || `PDF request failed (${response.status}).`, response.status);
    }
    return response.blob();
  },
  async list(page: number, filters?: Filters): Promise<Result> {
    if (demoMode) return preview.list(page, filters ? null : (await traveler()).id!, filters);
    const path = filters ? root + "/public/search" : root;
    const params = query({ page, q: filters?.q ?? "", countryCode: filters?.countryCode ?? "",
      cityId: filters?.cityId ?? "", duration: filters?.duration || "", minDays: filters?.minDays || "", maxDays: filters?.maxDays || "", sortBy: "updatedAt", limit: 10 });
    return request<Result>(path + "?" + params);
  },
  async get(id: string, isPublic: boolean) {
    if (demoMode) return preview.get(id, isPublic ? null : (await traveler()).id!);
    return request<Trip>(isPublic ? root + "/public/" + encodeURIComponent(id) : tripPath(id));
  },
  async mutate(action: Mutation) {
    if (demoMode) return preview.mutate(action, await traveler());
    return request<Trip>(action.path, action.method, action.body);
  },
  async summary(trip: Trip, currency: string) {
    if (demoMode) return preview.summary(trip, currency);
    return request<Summary>(tripPath(trip._id) + "/budget-summary?" + query({ currency }));
  },
  async report(id: string, reason: string, description: string) {
    if (demoMode) return preview.report(id, (await traveler()).id!);
    return request("/reports", "POST", { targetType: "itinerary", targetId: id, reason, description });
  },
  async hotels(id: string, group: Group, guests: number, rooms: number, page: number) {
    return request<Page<Hotel> & { results?: Hotel[] }>(tripPath(id) + "/hotels?" +
      query({ dayId: group.dayIds[0], guests, rooms, page, limit: 10 }));
  },
};
