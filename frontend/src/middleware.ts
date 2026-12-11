import { NextRequest, NextResponse } from "next/server";

// Only anonymous API responses can enter the public page cache. The URL used
// internally changes on every public edit, including moderation and unlinking.
export async function middleware(request: NextRequest) {
  if (process.env.NEXT_PUBLIC_API_MODE === "demo") return NextResponse.next();
  const url = request.nextUrl.clone();
  const [, section, segment] = url.pathname.split("/");
  const [id, requestedPage, requestedRevision] = segment.split("~");
  // Unknown content renders the app's styled not-found page (the page calls notFound() for this id).
  const notFoundPage = (headers?: HeadersInit) => { url.pathname = "/" + section + "/not-found"; return NextResponse.rewrite(url, { status: 404, headers }); };
  if (!/^[a-f0-9]{24}$/i.test(id)) return notFoundPage();
  const page = Number(requestedPage ?? url.searchParams.get("page"));
  const current = section === "authors" && Number.isSafeInteger(page) && page > 0 ? page : 1;
  const origin = (process.env.BACKEND_API_ORIGIN || process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:3001/api").replace(/\/$/, "");
  const path = section === "authors" ? "/authors/" + id + "?page=" + current + "&limit=10" : "/posts/" + id;
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const response = await fetch(origin + path, { cache: "no-store", redirect: "error" });
    if (!response.ok) {
      // A hidden or draft post is invisible anonymously but readable by its author and admins (GEN-10).
      // Signed-in visitors get the uncached page, which loads the post in the browser with their own cookies.
      if (section === "community" && segment === id && response.status === 404 && request.cookies.has("access_token"))
        return NextResponse.next({ headers });
      if (response.status === 404) return notFoundPage(headers);
      return new NextResponse("Content unavailable", { status: 503, headers });
    }
    const digest = await crypto.subtle.digest("SHA-256", await response.arrayBuffer());
    const revision = Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2, "0")).join("");
    // Some reverse proxies forward the rewritten URL through middleware again.
    // Serve only the exact version that is still publicly readable.
    if (segment !== id) {
      if (requestedRevision !== revision || segment !== id + "~" + current + "~" + revision)
        return notFoundPage(headers);
      return NextResponse.next({ headers });
    }
    url.pathname = "/" + section + "/" + id + "~" + current + "~" + revision;
    return NextResponse.rewrite(url, { headers });
  } catch {
    return new NextResponse("Content unavailable", { status: 503, headers });
  }
}

export const config = { matcher: ["/community/:id", "/authors/:id"] };
