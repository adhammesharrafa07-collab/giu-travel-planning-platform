'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, type CurrentUser } from '@/lib/api';
import { isAuthenticationError, loginHref, roleHomePath } from '@/lib/auth';

const copy = {
  airline_moderator: { label: 'AIRLINE MODERATOR', title: 'Your airline workspace', detail: 'Manage the airline assigned to your account. Inventory, schedules, policies, and passenger tools will appear here.' },
  hotel_moderator: { label: 'HOTEL MODERATOR', title: 'Your hotel workspace', detail: 'Manage the hotel assigned to your account. Rooms, availability, policies, and reservations will appear here.' },
} as const;

export function ProviderRoleLanding({ expectedRole }: { expectedRole: keyof typeof copy }) {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const route = expectedRole === 'airline_moderator' ? '/airline' : '/hotel';
  const content = copy[expectedRole];

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const current = await api.currentUser();
      if (current.role !== expectedRole) { router.replace(roleHomePath(current.role)); return; }
      setUser(current);
    } catch (reason) {
      if (/must change.*temporary password/i.test(reason instanceof Error ? reason.message : String(reason))) router.replace('/account?password=required');
      else if (isAuthenticationError(reason)) router.replace(loginHref(route));
      else setError(reason instanceof Error ? reason.message : 'Could not load your workspace.');
    } finally { setLoading(false); }
  }, [expectedRole, route, router]);

  useEffect(() => { void load(); }, [load]);

  async function signOut() {
    setBusy(true); setError('');
    try { await api.logoutAccount(); router.replace('/login'); }
    catch (reason) {
      if (isAuthenticationError(reason)) router.replace('/login?reason=expired');
      else setError(reason instanceof Error ? reason.message : 'Could not sign out.');
    } finally { setBusy(false); }
  }

  if (loading || (!user && !error)) return <main className="account-workspace"><div className="account-loading"><i className="account-spinner"/>Loading your workspace…</div></main>;
  if (error && !user) return <main className="account-workspace"><section className="account-panel account-error-panel"><span className="account-kicker">{content.label}</span><h1>Workspace unavailable</h1><p>{error}</p><button className="account-button secondary" onClick={() => void load()}>Try again</button><Link href="/account">Account settings</Link></section></main>;

  const assignedProvider = expectedRole === 'airline_moderator' ? user?.assignedAirline : user?.assignedHotel;
  return <main className="account-workspace">
    <header className="account-topbar"><Link className="account-brand compact-brand" href={route}><span className="account-brand-mark">✦</span><span><b>GIU Travel</b><small>PROVIDER WORKSPACE</small></span></Link><div className="account-top-actions"><span className="account-role-chip">{expectedRole === 'airline_moderator' ? 'Airline moderator' : 'Hotel moderator'}</span><button className="account-button secondary" onClick={() => void signOut()} disabled={busy}>{busy ? 'Signing out…' : 'Sign out'}</button></div></header>
    <div className="account-workspace-inner provider-landing-inner"><div className="account-page-title"><div><span className="account-kicker">{content.label}</span><h1>{content.title}</h1><p>Welcome, {user?.name}. You are signed in with your assigned provider account.</p></div><Link className="account-back-link" href="/account">Account settings →</Link></div>
      {error && <div className="account-alert" role="alert">{error}</div>}
      <section className="account-panel provider-landing-panel"><span className="provider-landing-icon">{expectedRole === 'airline_moderator' ? '✈' : '⌂'}</span><div><h2>{user?.name}</h2><p>{content.detail}</p>{assignedProvider && <small>Assigned provider ID · <code>{assignedProvider}</code></small>}</div></section>
      <p className="provider-landing-handoff">This role-checked landing page is ready for the provider management routes to be integrated. Your role and provider assignment are loaded from the current-user session.</p>
    </div>
  </main>;
}
