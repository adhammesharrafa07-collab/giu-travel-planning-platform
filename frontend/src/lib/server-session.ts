import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { roleHomePath } from "./auth";

export type SessionRole = "tourist" | "admin" | "airline_moderator" | "hotel_moderator";

export type ServerSessionUser = {
  id: string;
  name: string;
  email: string;
  role: SessionRole;
  mustChangePassword?: boolean;
};

function backendOrigin() {
  return (process.env.BACKEND_API_ORIGIN || process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:3001/api").replace(/\/$/, "");
}

/**
 * Dynamic SSR session lookup (PDF section 9: dashboards and private pages are
 * rendered per request). Reads the httpOnly access cookie on the server and
 * asks the NestJS backend who it belongs to. Nothing here is cached, and the
 * cookie never reaches client-side JavaScript (ACC-19).
 *
 * Returns null when the session is unknown (no access cookie, expired token or
 * backend unavailable). Callers must not treat null as "signed out": the client
 * still owns the silent refresh flow, which uses the /api/auth-scoped refresh
 * cookie the frontend server never sees. Backend authorization stays
 * authoritative regardless (GEN-13).
 */
export async function getServerSessionUser(): Promise<ServerSessionUser | null> {
  const token = (await cookies()).get("access_token")?.value;
  if (!token) return null;
  try {
    const response = await fetch(`${backendOrigin()}/auth/me`, {
      headers: { cookie: `access_token=${encodeURIComponent(token)}` },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { user?: ServerSessionUser };
    return body.user ?? null;
  } catch {
    return null;
  }
}

/**
 * Server-side role gate for role workspaces. A signed-in user with a different
 * role is redirected to their own home page before any workspace markup is
 * rendered. Unknown sessions fall through to the client, which refreshes or
 * sends the visitor to login with a return path (ACC-10).
 */
export async function requireRoleOrFallThrough(allowed: SessionRole[]) {
  const user = await getServerSessionUser();
  if (user && !allowed.includes(user.role)) redirect(roleHomePath(user.role));
  return user;
}
