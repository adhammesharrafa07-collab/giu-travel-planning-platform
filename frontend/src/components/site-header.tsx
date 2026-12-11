"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api, type CurrentUser } from "@/lib/api";
import { loginHref, registerHref, roleHomePath } from "@/lib/auth";

// Pages with their own full-screen shell (auth forms and staff workspaces) do not show the site header.
const HIDDEN = /^\/(login|register|forgot-password|reset-password|verify-email|admin|airline|hotel)(\/|$)/;

const sections = [
  { href: "/flights", label: "Flights", match: /^\/flights(\/|$)/ },
  { href: "/hotels", label: "Hotels", match: /^\/(hotels|reservations)(\/|$)/ },
  { href: "/itineraries/explore", label: "Itineraries", match: /^\/itineraries(\/|$)/ },
  { href: "/community", label: "Community", match: /^\/(community|authors|my\/posts)(\/|$)/ },
];

const travelerLinks = [
  { href: "/flights/bookings", label: "My flights" },
  { href: "/reservations", label: "My hotel stays" },
  { href: "/itineraries", label: "My itineraries" },
  { href: "/my/posts", label: "My stories" },
  { href: "/account/favorites", label: "Favorites" },
  { href: "/account", label: "Account settings" },
];

const staffHome: Record<string, string> = { admin: "Admin dashboard", airline_moderator: "Airline workspace", hotel_moderator: "Hotel workspace" };

export function SiteHeader() {
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [checked, setChecked] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");
  const menu = useRef<HTMLDetailsElement>(null);
  const hidden = HIDDEN.test(pathname);

  useEffect(() => {
    if (hidden) return;
    let active = true;
    api.currentUser().then(
      (current) => { if (active) setUser(current); },
      () => { if (active) setUser(null); },
    ).finally(() => { if (active) setChecked(true); });
    if (menu.current) menu.current.open = false;
    return () => { active = false; };
  }, [pathname, hidden]);

  if (hidden) return null;

  async function signOut() {
    setSigningOut(true); setError("");
    try {
      await api.logoutAccount();
      setUser(null);
      router.replace("/login");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign out. Try again.");
    } finally { setSigningOut(false); }
  }

  const firstName = user?.name?.split(" ")[0] ?? "Account";
  const isTraveler = user?.role === "tourist";

  return <header className="gt-header">
    <div className="gt-header-inner">
      <Link href="/" className="gt-brand" aria-label="GIU Travel home"><span className="gt-brand-mark" aria-hidden="true">✦</span><span>GIU Travel</span></Link>
      <nav className="gt-sections" aria-label="Main">
        {sections.map((s) => <Link key={s.href} href={s.href} aria-current={s.match.test(pathname) ? "page" : undefined}>{s.label}</Link>)}
      </nav>
      <div className="gt-account">
        {!checked ? <span className="gt-muted" role="status">Checking session…</span>
          : !user ? <>
            <Link href={loginHref(pathname === "/" ? undefined : pathname)} className="gt-link">Sign in</Link>
            <Link href={registerHref(pathname === "/" ? undefined : pathname)} className="gt-button">Create account</Link>
          </>
          : <>
            {!isTraveler && <Link href={roleHomePath(user.role)} className="gt-button">{staffHome[user.role] ?? "Dashboard"}</Link>}
            <details className="gt-menu" ref={menu}>
              <summary aria-label={`Account menu for ${user.name}`}><span className="gt-avatar" aria-hidden="true">{firstName.slice(0, 1).toUpperCase()}</span><span className="gt-menu-name">{firstName}</span></summary>
              <div className="gt-menu-panel">
                <p className="gt-menu-who"><b>{user.name}</b><small>{user.email}</small></p>
                {(isTraveler ? travelerLinks : [{ href: roleHomePath(user.role), label: staffHome[user.role] ?? "Dashboard" }, { href: "/account", label: "Account settings" }])
                  .map((l) => <Link key={l.href} href={l.href} aria-current={pathname === l.href ? "page" : undefined}>{l.label}</Link>)}
                <button type="button" onClick={() => void signOut()} disabled={signingOut}>{signingOut ? "Signing out…" : "Sign out"}</button>
              </div>
            </details>
          </>}
      </div>
    </div>
    {error && <p className="gt-error" role="alert">{error}</p>}
  </header>;
}
