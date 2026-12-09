"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, type CurrentUser } from "@/lib/api";

export function FlightNavigation() {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api.currentUser().then(
      (current) => { if (active) setUser(current); },
      () => { if (active) setUser(null); },
    ).finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, []);

  async function signOut() {
    setSigningOut(true);
    setError("");
    try {
      await api.logoutAccount();
      setUser(null);
      router.replace("/login");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign out. Try again.");
    } finally {
      setSigningOut(false);
    }
  }

  return <>
    <nav aria-label="Flight navigation">
      <Link href="/flights">Flight search</Link>
      <Link href="/flights/bookings">My flights</Link>
      <Link href="/itineraries/explore">Itineraries</Link>
      <Link href="/account">Account</Link>
      {checking ? <span className="flight-session" role="status">Checking session…</span>
        : user ? <button className="flight-nav-action" type="button" onClick={() => void signOut()} disabled={signingOut}>
          {signingOut ? "Signing out…" : "Sign out"}
        </button>
        : <Link href="/login">Sign in</Link>}
    </nav>
    {error && <p className="flight-error" role="alert">{error}</p>}
  </>;
}
