'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, demoMode, type Account, type AuditEntry, type Booking, type Notice, type Provider, type ProviderAnalytics, type Report, type ReferenceCity } from '@/lib/api';
import { ConfirmationDialog, EmptyState, ImageUploadGuidance, Pagination, StatusBadge as Status } from '@/components/admin-ui';
import { PLATFORM_CURRENCY } from '@/lib/currency';

type Section = 'overview' | 'accounts' | 'providers' | 'bookings' | 'reports' | 'audit';
const nav: { id: Section; label: string; icon: string }[] = [
  { id: 'overview', label: 'Overview', icon: '◫' }, { id: 'accounts', label: 'Accounts', icon: '♙' },
  { id: 'providers', label: 'Providers', icon: '⌂' }, { id: 'bookings', label: 'Bookings', icon: '▤' },
  { id: 'reports', label: 'Reports', icon: '⚑' }, { id: 'audit', label: 'Audit log', icon: '◷' },
];

function initials(name = '') { return name.trim().split(/\s+/).slice(0, 2).map((s) => s[0]).join('').toUpperCase() || 'A'; }
function date(value?: string) { return value ? new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—'; }
function fullDate(value?: string) { return value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—'; }
function idOf(row: { id?: string; _id?: string }) { return row.id ?? row._id ?? ''; }
function temporaryPassword() { const bytes = crypto.getRandomValues(new Uint8Array(8)); return `GIU-${Array.from(bytes, (byte) => byte.toString(36).padStart(2, '0')).join('')}!26`; }
function isAdminSessionError(error: unknown) { const message = error instanceof Error ? error.message : String(error ?? ''); return /unauthorized|\b401\b|authentication required|session expired|administrator access is required/i.test(message); }

export function AdminDashboard() {
  const [section, setSection] = useState<Section>('overview');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [providerAnalytics, setProviderAnalytics] = useState<ProviderAnalytics>();
  const [providerAnalyticsLoading, setProviderAnalyticsLoading] = useState(false);
  const [providerAnalyticsError, setProviderAnalyticsError] = useState('');
  const [analyticsFrom, setAnalyticsFrom] = useState('');
  const [analyticsTo, setAnalyticsTo] = useState('');
  const [notices, setNotices] = useState<Notice[]>([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [currentUser, setCurrentUser] = useState<{ name?: string; email?: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [accountsTotal, setAccountsTotal] = useState(0);
  const [activeAccountsTotal, setActiveAccountsTotal] = useState(0);
  const [accountsPageCount, setAccountsPageCount] = useState(1);
  const [providersTotal, setProvidersTotal] = useState(0);
  const [activeProvidersTotal, setActiveProvidersTotal] = useState(0);
  const [providersPage, setProvidersPage] = useState(1);
  const [providersPageCount, setProvidersPageCount] = useState(1);
  const [providerQuery, setProviderQuery] = useState('');
  const [providerStatus, setProviderStatus] = useState('all');
  const [bookingsTotal, setBookingsTotal] = useState(0);
  const [bookingPage, setBookingPage] = useState(1);
  const [bookingPageCount, setBookingPageCount] = useState(1);
  const [reportsTotal, setReportsTotal] = useState(0);
  const [openReportsTotal, setOpenReportsTotal] = useState(0);
  const [reportStatusCounts, setReportStatusCounts] = useState<Record<string,number>>({pending:0,under_review:0,resolved:0,dismissed:0});
  const [reportPage, setReportPage] = useState(1);
  const [reportPageCount, setReportPageCount] = useState(1);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditPage, setAuditPage] = useState(1);
  const [auditPageCount, setAuditPageCount] = useState(1);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [accountFrom, setAccountFrom] = useState('');
  const [accountTo, setAccountTo] = useState('');
  const [accountPage, setAccountPage] = useState(1);
  const [bookingType, setBookingType] = useState('all');
  const [bookingStatus, setBookingStatus] = useState('all');
  const [bookingFrom, setBookingFrom] = useState('');
  const [bookingTo, setBookingTo] = useState('');
  const [reportFilter, setReportFilter] = useState('pending');
  // Bumped after every snapshot refresh so the open section re-applies its filters and page
  // (the snapshot holds unfiltered first pages and must not replace a filtered list).
  const [snapshotVersion, setSnapshotVersion] = useState(0);
  const [contentType, setContentType] = useState<'post'|'comment'>('post');
  const [contentId, setContentId] = useState('');
  const [modal, setModal] = useState<'provider' | 'moderator' | null>(null);
  const [pendingAction, setPendingAction] = useState<{ label: string; run: () => Promise<void> } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const handleAdminSessionExpired = useCallback(() => {
    setModal(null);
    setNeedsLogin(true);
    setError('Your administrator session expired. Sign in again to continue.');
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const result = await api.adminSnapshot();
      setAccounts(result.accounts); setProviders(result.providers); setBookings(result.bookings);
      setReports(result.reports); setAudit(result.audit); setNotices(result.notifications);
      setUnreadNotifications(result.unreadNotifications);
      setAccountsTotal(result.accountTotal); setAccountsPageCount(result.accountPages);
      setActiveAccountsTotal(result.activeAccountTotal); setProvidersTotal(result.providerTotal); setActiveProvidersTotal(result.activeProviderTotal); setBookingsTotal(result.bookingTotal); setBookingPageCount(Math.max(1, Math.ceil(result.bookingTotal / 10)));
      setReportsTotal(result.reportTotal); setOpenReportsTotal(result.openReportTotal); setReportStatusCounts(result.reportCounts); setReportPageCount(Math.max(1, Math.ceil(result.reportTotal / 10)));
      setAuditTotal(result.auditTotal); setAuditPageCount(Math.max(1, Math.ceil(result.auditTotal / 10)));
      setCurrentUser(result.currentUser ?? { name: 'Platform admin', email: 'admin@giu.edu.eg' });
      setSnapshotVersion((version) => version + 1);
    } catch (e) { const message = e instanceof Error ? e.message : 'Could not load the admin workspace.'; setError(message); setNeedsLogin(isAdminSessionError(e)); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (section !== 'overview') return;
    if (analyticsFrom && analyticsTo && analyticsFrom > analyticsTo) {
      setProviderAnalyticsError('Start date must be on or before the end date.');
      setProviderAnalytics(undefined);
      return;
    }
    let current = true;
    setProviderAnalyticsLoading(true);
    setProviderAnalyticsError('');
    void api.providerAnalytics({ from: analyticsFrom || undefined, to: analyticsTo || undefined })
      .then(result => { if (current) setProviderAnalytics(result); })
      .catch(error => { if (current) setProviderAnalyticsError(error instanceof Error ? error.message : 'Could not load provider analytics.'); })
      .finally(() => { if (current) setProviderAnalyticsLoading(false); });
    return () => { current = false; };
  }, [section, analyticsFrom, analyticsTo]);
  useEffect(() => { if (!toast) return; const timer = window.setTimeout(() => setToast(''), toast.includes('temporary password:') ? 15000 : 3500); return () => window.clearTimeout(timer); }, [toast]);

  useEffect(() => {
    if (demoMode || section !== 'accounts') return;
    let current = true;
    void api.listAccounts({page:accountPage,search:query,role:roleFilter==='all'?undefined:roleFilter,status:statusFilter==='all'?undefined:statusFilter,from:accountFrom,to:accountTo}).then((result)=>{if(current){setAccounts(result.items);setAccountsTotal(result.pagination.total);setAccountsPageCount(Math.max(1,result.pagination.totalPages));}}).catch((e)=>{if(current){setError(e instanceof Error?e.message:'Could not load accounts.');if(isAdminSessionError(e))setNeedsLogin(true);}});
    return ()=>{current=false;};
  },[section,accountPage,query,roleFilter,statusFilter,accountFrom,accountTo,snapshotVersion]);
  useEffect(() => {
    if (demoMode || section !== 'providers') return;
    let current=true;
    void api.listProviders({page:providersPage,search:providerQuery,status:providerStatus==='all'?undefined:providerStatus}).then((result)=>{if(current){setProviders(result.items);setProvidersTotal(result.pagination.total);setProvidersPageCount(Math.max(1,result.pagination.totalPages));}}).catch((e)=>{if(current){setError(e instanceof Error?e.message:'Could not load providers.');if(isAdminSessionError(e))setNeedsLogin(true);}});
    return ()=>{current=false;};
  },[section,providersPage,providerQuery,providerStatus,snapshotVersion]);
  useEffect(() => {
    if (demoMode || section !== 'bookings') return;
    let current=true;
    void api.listBookings({page:bookingPage,type:bookingType==='all'?undefined:bookingType,status:bookingStatus==='all'?undefined:bookingStatus,from:bookingFrom,to:bookingTo}).then((result)=>{if(current){setBookings(result.items);setBookingsTotal(result.pagination.total);setBookingPageCount(Math.max(1,result.pagination.totalPages));}}).catch((e)=>{if(current){setError(e instanceof Error?e.message:'Could not load bookings.');if(isAdminSessionError(e))setNeedsLogin(true);}});
    return ()=>{current=false;};
  },[section,bookingPage,bookingType,bookingStatus,bookingFrom,bookingTo,snapshotVersion]);
  useEffect(() => {
    if (demoMode || section !== 'reports') return;
    let current=true;
    void api.listReports({page:reportPage,status:reportFilter==='all'?undefined:reportFilter}).then((result)=>{if(current){setReports(result.items);setReportsTotal(result.pagination.total);setReportPageCount(Math.max(1,result.pagination.totalPages));}}).catch((e)=>{if(current){setError(e instanceof Error?e.message:'Could not load reports.');if(isAdminSessionError(e))setNeedsLogin(true);}});
    return ()=>{current=false;};
  },[section,reportPage,reportFilter,snapshotVersion]);
  useEffect(() => {
    if (demoMode || section !== 'audit') return;
    let current=true;
    void api.listAudit({page:auditPage}).then((result)=>{if(current){setAudit(result.items);setAuditTotal(result.pagination.total);setAuditPageCount(Math.max(1,result.pagination.totalPages));}}).catch((e)=>{if(current){setError(e instanceof Error?e.message:'Could not load audit log.');if(isAdminSessionError(e))setNeedsLogin(true);}});
    return ()=>{current=false;};
  },[section,auditPage,snapshotVersion]);

  const filteredAccounts = useMemo(() => accounts.filter((a) => {
    const matchesQuery = `${a.name ?? ''} ${a.email ?? ''}`.toLowerCase().includes(query.toLowerCase());
    const created=a.createdAt?new Date(a.createdAt).getTime():0;
    return matchesQuery && (roleFilter === 'all' || a.role === roleFilter) && (statusFilter === 'all' || (a.status ?? 'active') === statusFilter) && (!accountFrom||created>=new Date(accountFrom).getTime()) && (!accountTo||created<=new Date(`${accountTo}T23:59:59`).getTime());
  }), [accounts, query, roleFilter, statusFilter, accountFrom, accountTo]);
  const accountPages = demoMode ? Math.max(1, Math.ceil(filteredAccounts.length / 10)) : accountsPageCount;
  const accountRows = demoMode ? filteredAccounts.slice((accountPage - 1) * 10, accountPage * 10) : accounts;
  const filteredBookings = demoMode ? bookings.filter((b) => {
    const created = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    const after = !bookingFrom || created >= new Date(bookingFrom).getTime();
    const before = !bookingTo || created <= new Date(`${bookingTo}T23:59:59`).getTime();
    return (bookingType === 'all' || b.type === bookingType) && (bookingStatus === 'all' || (b.status ?? '').toLowerCase() === bookingStatus) && after && before;
  }) : bookings;
  const filteredReports = demoMode ? reports.filter((r) => reportFilter === 'all' || (r.status ?? 'pending') === reportFilter) : reports;
  const pendingReports = demoMode ? reports.filter((r) => ['pending', 'under_review'].includes(r.status ?? 'pending')).length : openReportsTotal;
  const activeAccounts = demoMode ? accounts.filter((a) => (a.status ?? 'active') === 'active').length : activeAccountsTotal;
  const activeProviders = demoMode ? providers.filter((p) => p.isActive !== false).length : activeProvidersTotal;
  const filteredProviders = demoMode ? providers.filter((p)=>p.name.toLowerCase().includes(providerQuery.toLowerCase())&&(providerStatus==='all'||(providerStatus==='active'?p.isActive!==false:p.isActive===false))) : providers;
  const providerTotalShown=demoMode?filteredProviders.length:providersTotal;
  const providerPages=demoMode?Math.max(1,Math.ceil(filteredProviders.length/10)):providersPageCount;
  const providerRows=demoMode?filteredProviders.slice((providersPage-1)*10,providersPage*10):providers;
  const bookingTotalShown=demoMode?filteredBookings.length:bookingsTotal;
  const bookingPages=demoMode?Math.max(1,Math.ceil(filteredBookings.length/10)):bookingPageCount;
  const bookingRows=demoMode?filteredBookings.slice((bookingPage-1)*10,bookingPage*10):filteredBookings;
  const reportTotalShown=demoMode?filteredReports.length:reportsTotal;
  const reportPages=demoMode?Math.max(1,Math.ceil(filteredReports.length/10)):reportPageCount;
  const reportRows=demoMode?filteredReports.slice((reportPage-1)*10,reportPage*10):filteredReports;
  const auditRows=demoMode?audit.slice((auditPage-1)*10,auditPage*10):audit;

  async function runAction(label: string, run: () => Promise<void>) {
    setActionBusy(true);
    try { await run(); await refresh(); setAccountPage(1); setBookingPage(1); setReportPage(1); setAuditPage(1); setToast(label); }
    catch (e) { const message = e instanceof Error ? e.message : 'Action could not be completed.'; setToast(message); if (isAdminSessionError(e)) { setNeedsLogin(true); setError('Your administrator session expired. Sign in again to continue.'); } }
    finally { setPendingAction(null); setActionBusy(false); }
  }
  async function markRead(id: string) { const selected=notices.find((n)=>idOf(n)===id); try { await api.markNotificationRead(id); setNotices((all) => all.map((n) => idOf(n) === id ? { ...n, read: true } : n)); if(selected&&!selected.read)setUnreadNotifications((count)=>Math.max(0,count-1)); } catch (e) { setToast(e instanceof Error ? e.message : 'Could not mark the notification as read.'); if (isAdminSessionError(e)) { setNeedsLogin(true); setError('Your administrator session expired. Sign in again to continue.'); } } }
  async function markAllRead() { try { await api.markAllNotificationsRead(); setNotices((all) => all.map((n) => ({ ...n, read: true }))); setUnreadNotifications(0); } catch (e) { setToast(e instanceof Error ? e.message : 'Could not mark notifications as read.'); if (isAdminSessionError(e)) { setNeedsLogin(true); setError('Your administrator session expired. Sign in again to continue.'); } } }
  async function logout() { if (demoMode) { setToast('Demo mode does not use signed-in sessions.'); return; } try { await api.logout(); setCurrentUser(null); setNeedsLogin(true); setToast('Signed out.'); } catch (e) { setToast(e instanceof Error ? e.message : 'Could not sign out.'); } }

  return <div className="app-frame">
    <aside className="sidebar">
      <a className="brand" href="/admin"><span className="brand-mark">G</span><span><b>GIU Travel</b><small>PLATFORM ADMIN</small></span></a>
      <div className="workspace-label">WORKSPACE</div>
      <nav aria-label="Admin sections">{nav.map((item) => <button key={item.id} className={`nav-item ${section === item.id ? 'active' : ''}`} onClick={() => { setSection(item.id); setAccountPage(1); }}><span className="nav-icon">{item.icon}</span>{item.label}{item.id === 'reports' && pendingReports > 0 && <span className="nav-count">{pendingReports}</span>}</button>)}</nav>
      <div className="sidebar-spacer" />
      <div className="help-card"><span className="help-icon">✦</span><b>Need a hand?</b><p>Check the shared API contract and integration notes.</p><a href="/docs/api/frontend-contract.md" target="_blank">View team notes <span>↗</span></a></div>
      <button className="profile-card" onClick={logout}><span className="avatar">{initials(currentUser?.name ?? 'Admin')}</span><span className="profile-copy"><b>{currentUser?.name ?? 'Signed out'}</b><small>{currentUser?.email ?? 'Click to sign out'}</small></span><span className="more">⋯</span></button>
    </aside>
    <main className="main-area">
      <header className="topbar"><div className="breadcrumbs"><span>Workspace</span><span className="crumb-sep">/</span><b>{nav.find((item) => item.id === section)?.label}</b></div><div className="top-actions"><span className={`mode-pill ${demoMode ? 'demo' : 'live'}`}><i />{demoMode ? 'Demo data' : 'Live API'}</span><button className="icon-button notification-button" aria-label={`Notifications${unreadNotifications ? `, ${unreadNotifications} unread` : ''}`} onClick={() => setNoticeOpen(!noticeOpen)}>♧{unreadNotifications > 0 && <span className="notification-count">{unreadNotifications > 9 ? '9+' : unreadNotifications}</span>}</button><span className="top-divider"/><span className="top-date">GIU · Admin</span></div>
        {noticeOpen && <div className="notice-popover"><div className="popover-head"><b>Notifications <span className="unread-inline">{unreadNotifications} unread</span></b><button onClick={() => void markAllRead()}>Mark all read</button></div>{notices.length ? notices.slice(0, 6).map((n) => <button className={`notice-row ${n.read ? 'read' : ''}`} key={idOf(n)} onClick={() => void markRead(idOf(n))}><span className="notice-dot"/><span><b>{n.title ?? n.type ?? 'Platform update'}</b><small>{n.message ?? 'You have a new platform notification.'}</small></span></button>) : <p className="empty-inline">You’re all caught up.</p>}</div>}
      </header>
      <div className="content-wrap">
        {needsLogin ? <AdminSignIn email={loginEmail} setEmail={setLoginEmail} password={loginPassword} setPassword={setLoginPassword} busy={loginBusy} onSubmit={async (e) => { e.preventDefault(); setLoginBusy(true); setError(''); try { await api.login(loginEmail, loginPassword); setNeedsLogin(false); setLoginPassword(''); await refresh(); } catch (err) { setError(err instanceof Error ? err.message : 'Sign in failed.'); } finally { setLoginBusy(false); } }} error={error} /> : error && <div className="alert alert-error"><span>!</span><div><b>Workspace could not load</b><p>{error}</p><button onClick={() => void refresh()}>Try again</button></div></div>}
        {loading && !accounts.length && <div className="loading-state"><span className="spinner"/>Loading workspace…</div>}
        {!error && <>
          {section === 'overview' && <Overview accountsTotal={demoMode?accounts.length:accountsTotal} providersTotal={demoMode?providers.length:providersTotal} bookingsTotal={demoMode?bookings.length:bookingsTotal} pendingReports={pendingReports} activeAccounts={activeAccounts} activeProviders={activeProviders} audit={audit} setSection={setSection} analytics={providerAnalytics} analyticsLoading={providerAnalyticsLoading} analyticsError={providerAnalyticsError} analyticsFrom={analyticsFrom} analyticsTo={analyticsTo} setAnalyticsFrom={setAnalyticsFrom} setAnalyticsTo={setAnalyticsTo} />}
          {section === 'accounts' && <section><PageHeading eyebrow="PEOPLE & ACCESS" title="Accounts" description="Manage travelers and moderator access across the platform." action={<button className="button button-primary" onClick={() => setModal('moderator')}><span>＋</span> Create moderator</button>} />
            <div className="filter-bar"><label className="searchbox"><span>⌕</span><input placeholder="Search name or email" value={query} onChange={(e) => { setQuery(e.target.value); setAccountPage(1); }}/></label><select value={roleFilter} onChange={(e) => { setRoleFilter(e.target.value); setAccountPage(1); }}><option value="all">All roles</option><option value="tourist">Traveler</option><option value="airline_moderator">Airline moderator</option><option value="hotel_moderator">Hotel moderator</option><option value="admin">Administrator</option></select><select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setAccountPage(1); }}><option value="all">All statuses</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="deactivated">Deactivated</option></select><label className="date-filter"><span>Joined from</span><input aria-label="Registered from" type="date" value={accountFrom} onChange={(e) => { setAccountFrom(e.target.value); setAccountPage(1); }} /></label><label className="date-filter"><span>To</span><input aria-label="Registered to" type="date" value={accountTo} onChange={(e) => { setAccountTo(e.target.value); setAccountPage(1); }} /></label><span className="result-count">{demoMode ? filteredAccounts.length : accountsTotal} accounts</span></div>
            <div className="panel table-panel"><div className="panel-heading"><div><b>All accounts</b><small>Search and manage platform access</small></div><span className="subtle-chip">{demoMode ? filteredAccounts.length : accountsTotal} results</span></div><div className="table-scroll"><table><thead><tr><th>ACCOUNT</th><th>ROLE</th><th>STATUS</th><th>REGISTERED</th><th className="right">ACTIONS</th></tr></thead><tbody>{accountRows.map((a) => <tr key={idOf(a)}><td><div className="person"><span className="avatar small">{initials(a.name)}</span><span><b>{a.name ?? 'Unnamed account'}</b><small>{a.email}</small></span></div></td><td><span className="role-label">{roleLabel(a.role)}</span></td><td><Status value={a.status ?? 'active'} /></td><td>{date(a.createdAt)}</td><td className="right"><div className="row-actions">{a.role !== 'admin' && <button className="text-button" onClick={() => setPendingAction({ label: `${a.status === 'active' ? 'Suspend' : 'Reactivate'} ${a.name ?? 'this account'}?`, run: () => runAction(a.status === 'active' ? 'Account suspended' : 'Account reactivated', () => api.setAccountStatus(idOf(a), a.status === 'active' ? 'suspended' : 'active')) })}>{a.status === 'active' ? 'Suspend' : 'Reactivate'}</button>}<button className="text-button muted" onClick={() => { const password = temporaryPassword(); setPendingAction({ label: `Reset password for ${a.name ?? a.email}? A temporary password will be generated.`, run: () => runAction(`Temporary password: ${password}`, () => api.resetPassword(idOf(a), password)) }); }}>Reset password</button></div></td></tr>)}</tbody></table>{accountRows.length === 0 && <EmptyState title="No accounts match" detail="Try another name, email, role, or status." />}</div><Pagination page={accountPage} pages={accountPages} setPage={setAccountPage} total={demoMode ? filteredAccounts.length : accountsTotal} /></div>
          </section>}
          {section === 'providers' && <section><PageHeading eyebrow="INVENTORY & ACCESS" title="Providers" description="Create provider profiles and control search availability. Provider status is separate from moderator account status." action={<button className="button button-primary" onClick={() => setModal('provider')}><span>＋</span> Add provider</button>} />
            <div className="info-banner"><span>ⓘ</span><p>Deactivating a provider hides it from search and prevents new bookings. Existing confirmed bookings remain valid. This action does not suspend its moderators.</p></div>
            <div className="filter-bar"><label className="searchbox"><span>⌕</span><input placeholder="Search provider name" value={providerQuery} onChange={(e) => {setProviderQuery(e.target.value);setProvidersPage(1);}} /></label><select value={providerStatus} onChange={(e)=>{setProviderStatus(e.target.value);setProvidersPage(1);}}><option value="all">All provider statuses</option><option value="active">Active</option><option value="deactivated">Deactivated</option></select><span className="result-count">{providerTotalShown} providers</span></div>
            <div className="provider-grid">{providerRows.map((p) => <article className="provider-card" key={idOf(p)}><div className="provider-top"><span className={`provider-logo ${p.type}`}>{p.type === 'airline' ? '✈' : '⌂'}</span><Status value={p.isActive === false ? 'deactivated' : 'active'} /></div><div className="provider-title"><div><h3>{p.name}</h3><span>{p.type === 'airline' ? `Airline · ${p.code ?? 'Provider'}` : 'Hotel provider'}</span></div><span className="provider-code">{p.code ?? p.city ?? 'GIU'}</span></div><div className="provider-meta"><span>Moderators assigned</span><b>{p.moderatorCount ?? '—'}</b></div><div className="provider-bottom"><small>{p.type === 'airline' ? 'AIRLINE PROFILE' : 'HOTEL PROFILE'}</small><button className={p.isActive === false ? 'button button-secondary compact' : 'button button-danger-soft compact'} onClick={() => setPendingAction({ label: `${p.isActive === false ? 'Reactivate' : 'Deactivate'} ${p.name}?`, run: () => runAction(p.isActive === false ? 'Provider reactivated' : 'Provider deactivated', () => api.setProviderStatus(p.type, idOf(p), p.isActive === false)) })}>{p.isActive === false ? 'Reactivate' : 'Deactivate'}</button></div></article>)}
              {providerRows.length === 0 && <div className="panel"><EmptyState title="No providers match" detail="Try another name or status." /></div>}
              <button className="provider-add" onClick={() => setModal('provider')}><span>＋</span><b>Add a provider</b><small>Create an airline or hotel profile</small></button>
            </div><div className="panel table-panel provider-pagination"><Pagination page={providersPage} pages={providerPages} setPage={setProvidersPage} total={providerTotalShown} /></div>
          </section>}
          {section === 'bookings' && <section><PageHeading eyebrow="PLATFORM ACTIVITY" title="Bookings" description="Read-only view of flight and hotel bookings across the platform." />
            <div className="filter-bar booking-filters"><select value={bookingType} onChange={(e) => {setBookingType(e.target.value);setBookingPage(1);}}><option value="all">All booking types</option><option value="flight">Flights</option><option value="hotel">Hotels</option></select><select value={bookingStatus} onChange={(e) => {setBookingStatus(e.target.value);setBookingPage(1);}}><option value="all">All statuses</option><option value="confirmed">Confirmed</option><option value="pending">Pending</option><option value="cancelled">Cancelled</option><option value="failed">Failed</option></select><label className="date-filter"><span>From</span><input aria-label="From date" type="date" value={bookingFrom} onChange={(e) => {setBookingFrom(e.target.value);setBookingPage(1);}} /></label><label className="date-filter"><span>To</span><input aria-label="To date" type="date" value={bookingTo} onChange={(e) => {setBookingTo(e.target.value);setBookingPage(1);}} /></label><span className="result-count">{bookingTotalShown} bookings</span></div>
            <div className="panel table-panel"><div className="panel-heading"><div><b>All bookings</b><small>Platform-wide · read only</small></div><span className="lock-chip">♙ Admin view</span></div><div className="table-scroll"><table><thead><tr><th>REFERENCE</th><th>TRAVELER</th><th>TYPE</th><th>BOOKED</th><th>AMOUNT</th><th>STATUS</th></tr></thead><tbody>{bookingRows.map((b) => <tr key={idOf(b)}><td><b className="mono">{b.reference ?? idOf(b).slice(-8).toUpperCase()}</b></td><td><div className="person compact-person"><span className="avatar small">{initials(b.userName)}</span><span><b>{b.userName ?? b.userEmail ?? 'Traveler'}</b><small>{b.userEmail ?? b.userId ?? ''}</small></span></div></td><td><span className={`type-chip ${b.type}`}>{b.type}</span></td><td>{date(b.createdAt)}</td><td><b>{b.currency ?? PLATFORM_CURRENCY} {Number(b.total ?? b.amount ?? 0).toLocaleString()}</b></td><td><Status value={b.status ?? 'pending'} /></td></tr>)}</tbody></table>{bookingRows.length === 0 && <EmptyState title="No bookings found" detail="Adjust the filters or date range to view bookings." />}</div><div className="table-foot">Showing {bookingRows.length} records <span>Booking management is read-only here.</span></div><Pagination page={bookingPage} pages={bookingPages} setPage={setBookingPage} total={bookingTotalShown} /></div>
          </section>}
          {section === 'reports' && <section><PageHeading eyebrow="COMMUNITY SAFETY" title="Reports" description="Review reports and resolve content concerns with a clear action trail." />
            <div className="panel manual-moderation"><div><b>Direct content moderation</b><small>Hide or delete supported posts and comments by their content ID.</small></div><select aria-label="Content type" value={contentType} onChange={(e)=>setContentType(e.target.value as 'post'|'comment')}><option value="post">Post</option><option value="comment">Comment</option></select><input aria-label="Content ID" placeholder="Paste post or comment ID" value={contentId} onChange={(e)=>setContentId(e.target.value)} /><button className="button button-danger-soft compact" disabled={!contentId.trim()} onClick={()=>setPendingAction({label:`Hide this ${contentType}? It will no longer appear publicly.`,run:()=>runAction('Content hidden',()=>api.moderateContent(contentType,contentId.trim(),'hide'))})}>Hide</button><button className="button button-danger compact" disabled={!contentId.trim()} onClick={()=>setPendingAction({label:`Permanently delete this ${contentType}? This cannot be undone.`,run:()=>runAction('Content deleted',()=>api.moderateContent(contentType,contentId.trim(),'delete'))})}>Delete</button></div>
            <div className="segmented">{[['pending','Open'],['under_review','In review'],['resolved','Resolved'],['dismissed','Dismissed'],['all','All reports']].map(([value,label]) => <button key={value} className={reportFilter === value ? 'selected' : ''} onClick={() => {setReportFilter(value);setReportPage(1);}}>{label}<span>{value === 'all' ? (demoMode ? reports.length : Object.values(reportStatusCounts).reduce((sum, count) => sum + count, 0)) : demoMode ? reports.filter((r) => (r.status ?? 'pending') === value).length : reportStatusCounts[value] ?? 0}</span></button>)}</div>
            <div className="report-list">{reportRows.map((r) => <article className="panel report-card" key={idOf(r)}><div className="report-icon">⚑</div><div className="report-content"><div className="report-head"><div><span className="report-kind">{r.targetType ?? 'Content'} report</span><span className="report-dot">·</span><span className="report-date">{date(r.createdAt)}</span></div><Status value={r.status ?? 'pending'} /></div><h3>{r.reason?.replaceAll('_', ' ') ?? 'Reported content'}</h3><p>{r.description ?? 'No additional description provided.'}</p><div className="report-target"><span>REPORTED ITEM</span><b>{r.targetType ?? 'Content'} · {String(r.targetId ?? '').slice(-9)}</b><span>By {r.reporterName ?? 'Platform user'}</span></div></div>{['pending','under_review'].includes(r.status ?? 'pending') && <div className="report-actions">{r.status==='pending'&&<button className="button button-secondary compact" onClick={() => setPendingAction({ label: 'Move this report into review?', run: () => runAction('Report moved to review', () => api.setReportStatus(idOf(r),'under_review')) })}>Start review</button>}<button className="button button-secondary compact" onClick={() => setPendingAction({ label: 'Dismiss this report?', run: () => runAction('Report dismissed', () => api.resolveReport(idOf(r), 'dismiss')) })}>Dismiss</button><button className="button button-secondary compact" onClick={() => setPendingAction({ label: 'Mark this report reviewed and resolved?', run: () => runAction('Report resolved', () => api.resolveReport(idOf(r), 'resolve')) })}>Resolve</button>{['post','comment'].includes((r.targetType??'').toLowerCase())&&<><button className="button button-danger-soft compact" onClick={() => setPendingAction({ label: `Hide the reported ${r.targetType} and resolve this report?`, run: () => runAction('Content hidden and report resolved', () => api.resolveReport(idOf(r), 'hide')) })}>Hide content</button><button className="button button-danger compact" onClick={() => setPendingAction({ label: `Permanently delete the reported ${r.targetType}? This cannot be undone.`, run: () => runAction('Content deleted and report resolved', () => api.resolveReport(idOf(r), 'delete')) })}>Delete</button></>}</div>}</article>)}{!reportRows.length && <div className="panel"><EmptyState title="No reports in this view" detail="New reports will appear here for review." /></div>}<div className="panel table-panel"><Pagination page={reportPage} pages={reportPages} setPage={setReportPage} total={reportTotalShown} /></div></div>
          </section>}
          {section === 'audit' && <section><PageHeading eyebrow="ACCOUNTABILITY" title="Audit log" description="A readable record of administrative and moderation actions." />
            <div className="panel table-panel"><div className="panel-heading"><div><b>Recent activity</b><small>Newest actions first</small></div><span className="lock-chip">Read only</span></div><div className="table-scroll"><table><thead><tr><th>EVENT</th><th>ACTOR</th><th>TARGET</th><th>DETAILS</th><th>TIME</th></tr></thead><tbody>{auditRows.map((entry) => <tr key={idOf(entry)}><td><span className="event-icon">◷</span><b>{humanize(entry.action)}</b></td><td>{entry.actorName ?? entry.actorEmail ?? String(entry.actorId ?? '').slice(-8)}</td><td><span className="role-label">{entry.targetType ?? 'Record'}</span><small className="subline">{String(entry.targetId ?? '').slice(-10)}</small></td><td className="audit-detail">{entry.details ? Object.entries(entry.details).map(([k,v]) => `${humanize(k)}: ${String(v)}`).join(' · ') : '—'}</td><td className="nowrap">{fullDate(entry.createdAt)}</td></tr>)}</tbody></table>{auditRows.length === 0 && <EmptyState title="No audit records" detail="Administrative activity will be listed here." />}</div><div className="table-foot">{auditTotal} records <span>Administrative actions are recorded by the backend.</span></div><Pagination page={auditPage} pages={auditPageCount} setPage={setAuditPage} total={auditTotal} /></div>
          </section>}
        </>}
        <footer className="footer"><span>GIU Travel Planning Platform</span><span>Administration · Member 1</span></footer>
      </div>
    </main>
    {toast && <div className="toast"><span>✓</span>{toast}<button aria-label="Dismiss" onClick={() => setToast('')}>×</button></div>}
    {modal && <CreateModal mode={modal} onClose={() => setModal(null)} onSessionExpired={handleAdminSessionExpired} onCreated={(message) => { setModal(null); setToast(message); void refresh(); }} />}
    {pendingAction && <ConfirmationDialog label={pendingAction.label} busy={actionBusy} onCancel={() => setPendingAction(null)} onConfirm={() => void pendingAction.run()} />}
  </div>;
}

function Overview({ accountsTotal, providersTotal, bookingsTotal, pendingReports, activeAccounts, activeProviders, audit, setSection, analytics, analyticsLoading, analyticsError, analyticsFrom, analyticsTo, setAnalyticsFrom, setAnalyticsTo }: { accountsTotal:number; providersTotal:number; bookingsTotal:number; pendingReports: number; activeAccounts: number; activeProviders: number; audit: AuditEntry[]; setSection: (s: Section) => void; analytics?: ProviderAnalytics; analyticsLoading: boolean; analyticsError: string; analyticsFrom: string; analyticsTo: string; setAnalyticsFrom: (value: string) => void; setAnalyticsTo: (value: string) => void }) {
  const latest = [...audit].slice(0, 5);
  return <section><div className="welcome-row"><div><div className="eyebrow">PLATFORM CONTROL</div><h1>Welcome, Admin <span className="wave">✦</span></h1><p>Here’s your platform pulse. Everything in one place.</p></div><span className="overview-stamp">GIU <i>✦</i> TRAVEL</span></div>
    <div className="stats-grid"><StatCard label="Total accounts" value={accountsTotal} note={`${activeAccounts} active`} accent="blue" icon="♙" trend="Platform access"/><StatCard label="Active providers" value={providersTotal ? `${activeProviders}/${providersTotal}` : '—'} note="Airlines & hotels" accent="green" icon="⌂" trend="Search availability"/><StatCard label="Bookings" value={bookingsTotal} note="Across all journeys" accent="amber" icon="▤" trend="Read-only overview"/><StatCard label="Open reports" value={pendingReports} note="Needs attention" accent="rose" icon="⚑" trend="Community safety"/> </div>
    <section className="panel table-panel provider-analytics"><div className="panel-heading"><div><b>Provider performance</b><small>Confirmed and completed bookings · gross booking value</small></div><div className="filter-bar"><label className="date-filter"><span>From</span><input aria-label="Analytics from" type="date" value={analyticsFrom} onChange={event => setAnalyticsFrom(event.target.value)} /></label><label className="date-filter"><span>To</span><input aria-label="Analytics to" type="date" value={analyticsTo} onChange={event => setAnalyticsTo(event.target.value)} /></label></div></div>
      {analyticsError ? <div className="alert alert-error"><span>!</span><div><b>Analytics unavailable</b><p>{analyticsError}</p></div></div> : analyticsLoading && !analytics ? <p role="status">Loading provider performance…</p> : analytics?.items.length ? <div className="table-scroll"><table><thead><tr><th>PROVIDER</th><th>TYPE</th><th>BOOKINGS</th><th>GROSS VALUE BY CURRENCY</th><th>STATUS</th></tr></thead><tbody>{analytics.items.map(item => <tr key={`${item.type}:${item.providerId}`}><td><b>{item.name}</b></td><td>{item.type === 'airline' ? 'Airline' : 'Hotel'}</td><td>{item.bookingCount}</td><td>{Object.entries(item.grossRevenueByCurrency).length ? Object.entries(item.grossRevenueByCurrency).map(([currency, amount]) => new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount)).join(' · ') : '—'}</td><td><Status value={item.isActive ? 'active' : 'deactivated'} /></td></tr>)}</tbody></table>{!analytics.items.some(item => item.bookingCount > 0) && <EmptyState title="No confirmed bookings in this period" detail="Bookings will appear after successful payment confirmation." compact />}</div> : <EmptyState title="No providers to report" detail="Add an airline or hotel provider to view performance." />}
      <p className="subline">{analytics?.from || analytics?.to ? `${analytics.from ?? 'Beginning'} to ${analytics.to ?? 'today'}` : 'All time'} · Revenue is gross of refunds and is grouped by original booking currency.</p>
    </section>
    <div className="overview-columns"><div className="panel quick-panel"><div className="panel-heading"><div><b>Admin shortcuts</b><small>Common platform actions</small></div><span className="heading-spark">✦</span></div><div className="shortcut-list"><button onClick={() => setSection('accounts')}><span className="shortcut-icon lilac">♙</span><span><b>Manage accounts</b><small>Search, filter, suspend or reset passwords</small></span><i>↗</i></button><button onClick={() => setSection('providers')}><span className="shortcut-icon mint">⌂</span><span><b>Manage providers</b><small>Create profiles and change availability</small></span><i>↗</i></button><button onClick={() => setSection('reports')}><span className="shortcut-icon peach">⚑</span><span><b>Review reports</b><small>{pendingReports ? `${pendingReports} open reports to review` : 'No reports need attention'}</small></span><i>↗</i></button></div></div>
      <div className="panel activity-panel"><div className="panel-heading"><div><b>Recent admin activity</b><small>Latest audit records</small></div><button className="link-button" onClick={() => setSection('audit')}>View log <span>→</span></button></div>{latest.length ? latest.map((entry) => <div className="activity-row" key={idOf(entry)}><span className="activity-dot"/><span className="activity-copy"><b>{humanize(entry.action)}</b><small>{entry.actorName ?? entry.actorEmail ?? 'Administrator'} · {entry.targetType ?? 'Record'}</small></span><time>{date(entry.createdAt)}</time></div>) : <EmptyState title="No recent activity" detail="Admin actions will show up here." compact />}</div></div>
    <div className="bottom-note"><span>✦</span><p><b>One platform, thoughtful journeys.</b> Keep provider status distinct from moderator access, and leave booking decisions to the backend.</p><button onClick={() => setSection('bookings')}>View bookings →</button></div>
  </section>;
}
function AdminSignIn({ email, setEmail, password, setPassword, busy, onSubmit, error }: { email: string; setEmail: (v: string) => void; password: string; setPassword: (v: string) => void; busy: boolean; onSubmit: (e: React.FormEvent) => void; error: string }) { return <div className="access-panel panel"><span className="provider-logo airline">♙</span><div className="eyebrow">SECURE ADMIN ACCESS</div><h1>Sign in to continue</h1><p>Your session is missing or expired. Use an administrator account to open this workspace.</p><form onSubmit={onSubmit}><label className="field-label">Email address<input required type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="admin@example.com" /></label><label className="field-label">Password<input required type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>{error && <div className="form-error">{error}</div>}<button className="button button-primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in securely'}</button></form><small>Authentication uses secure httpOnly cookies. Credentials are not saved in browser storage.</small></div>; }
function StatCard({ label, value, note, accent, icon, trend }: { label: string; value: string | number; note: string; accent: string; icon: string; trend: string }) { return <article className={`stat-card ${accent}`}><div className="stat-top"><span>{label}</span><i>{icon}</i></div><div className="stat-number">{value}</div><div className="stat-bottom"><span>{note}</span><small>{trend}</small></div><span className="stat-orbit"/></article>; }
function PageHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: React.ReactNode }) { return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>{action}</div>; }

function roleLabel(role = '') { return ({ tourist: 'Traveler', airline_moderator: 'Airline moderator', hotel_moderator: 'Hotel moderator', admin: 'Administrator' } as Record<string,string>)[role] ?? role; }
function humanize(value = '') { return value.toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase()); }

function CreateModal({ mode, onClose, onSessionExpired, onCreated }: { mode: 'provider' | 'moderator'; onClose: () => void; onSessionExpired: () => void; onCreated: (message: string) => void }) {
  const [type, setType] = useState<'airline' | 'hotel'>('airline');
  const [name, setName] = useState(''); const [code, setCode] = useState(''); const [logo, setLogo] = useState('');
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [providerId, setProviderId] = useState('');
  const [description, setDescription] = useState(''); const [address, setAddress] = useState(''); const [cityId, setCityId] = useState('');
  const [starRating, setStarRating] = useState('4'); const [checkInTime, setCheckInTime] = useState('14:00'); const [checkOutTime, setCheckOutTime] = useState('11:00'); const [amenities, setAmenities] = useState('');
  const [cities, setCities] = useState<ReferenceCity[]>([]); const [providerChoices, setProviderChoices] = useState<Provider[]>([]);
  const [busy, setBusy] = useState(false); const [loadingChoices, setLoadingChoices] = useState(false); const [error, setError] = useState('');
  const title = mode === 'moderator' ? 'Create a moderator' : 'Create provider profile';

  useEffect(() => {
    let current = true;
    if (mode === 'provider' && type === 'hotel') {
      setLoadingChoices(true);
      void api.listCities().then((result) => { if (current) { setCities(result); if (result[0]) setCityId((selected) => selected || result[0].cityId); } }).catch((e) => { if (current) { if (isAdminSessionError(e)) onSessionExpired(); else setError(e instanceof Error ? e.message : 'Could not load seeded cities.'); } }).finally(() => { if (current) setLoadingChoices(false); });
    }
    if (mode === 'moderator') {
      setProviderId(''); setLoadingChoices(true);
      void api.listProviderChoices(type).then((result) => { if (current) { setProviderChoices(result); if (result[0]) setProviderId(idOf(result[0])); } }).catch((e) => { if (current) { if (isAdminSessionError(e)) onSessionExpired(); else setError(e instanceof Error ? e.message : 'Could not load active providers.'); } }).finally(() => { if (current) setLoadingChoices(false); });
    }
    return () => { current = false; };
  }, [mode, type, onSessionExpired]);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      if (mode === 'provider') {
        const hotel = { name, description, address, cityId, starRating: Number(starRating), checkInTime, checkOutTime, amenities: amenities.split(',').map((item) => item.trim()).filter(Boolean) };
        await api.createProvider(type, type === 'airline' ? { name, code: code.toUpperCase(), logo: logo || undefined } : hotel);
        onCreated(`${type === 'airline' ? 'Airline' : 'Hotel'} profile created`);
      } else {
        const temp = password || temporaryPassword();
        await api.createModerator({ name, email, password: temp, role: type === 'airline' ? 'airline_moderator' : 'hotel_moderator', ...(type === 'airline' ? { assignedAirline: providerId } : { assignedHotel: providerId }) });
        onCreated(`Moderator created · temporary password: ${temp}`);
      }
    } catch (err) { if (isAdminSessionError(err)) onSessionExpired(); else setError(err instanceof Error ? err.message : 'Could not save. Check the fields and try again.'); }
    finally { setBusy(false); }
  }
  return <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><div className="form-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div className="form-modal-head"><div><span className="eyebrow">ADMIN ACTION</span><h2 id="modal-title">{title}</h2><p>{mode === 'moderator' ? 'Assign one moderator to exactly one active provider.' : 'Add a provider to the GIU travel network.'}</p></div><button className="close-button" onClick={onClose} aria-label="Close">×</button></div>
    <form onSubmit={(e) => void submit(e)}><label className="field-label">{mode === 'moderator' ? 'Provider type' : 'Provider type'}<select value={type} onChange={(e) => setType(e.target.value as 'airline'|'hotel')}><option value="airline">Airline</option><option value="hotel">Hotel</option></select></label>
      {mode === 'provider' ? <><label className="field-label">{type === 'airline' ? 'Airline name' : 'Hotel name'}<input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder={type === 'airline' ? 'e.g. EgyptAir' : 'e.g. Garden View Cairo'} /></label>{type === 'airline' ? <><label className="field-label">Airline code<input required maxLength={3} pattern="[A-Za-z0-9]{2,3}" value={code} onChange={(e) => setCode(e.target.value)} placeholder="MS" /></label><label className="field-label">Logo URL <span className="optional">Optional</span><input type="url" value={logo} onChange={(e) => setLogo(e.target.value)} placeholder="https://…" /></label><ImageUploadGuidance><span>Enter an existing hosted image URL; upload support is owned by the shared media flow.</span></ImageUploadGuidance></> : <><label className="field-label">Description<textarea required maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="A short introduction to the property" /></label><div className="field-row"><label className="field-label">Seeded city<select required value={cityId} disabled={loadingChoices || !cities.length} onChange={(e) => setCityId(e.target.value)}><option value="">{loadingChoices ? 'Loading cities…' : 'Select a city'}</option>{cities.map((city) => <option key={city.cityId} value={city.cityId}>{city.name}{city.countryCode ? ` · ${city.countryCode}` : ''}</option>)}</select></label><label className="field-label">Address<input required maxLength={300} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street and area" /></label></div><div className="field-row"><label className="field-label">Star rating<select value={starRating} onChange={(e) => setStarRating(e.target.value)}>{[1,2,3,4,5].map((n)=><option key={n} value={n}>{n} star{n>1?'s':''}</option>)}</select></label><label className="field-label">Amenities <span className="optional">Comma separated</span><input value={amenities} onChange={(e) => setAmenities(e.target.value)} placeholder="Wi-Fi, Pool, Breakfast" /></label></div><div className="field-row"><label className="field-label">Check-in time<input required type="time" value={checkInTime} onChange={(e) => setCheckInTime(e.target.value)} /></label><label className="field-label">Check-out time<input required type="time" value={checkOutTime} onChange={(e) => setCheckOutTime(e.target.value)} /></label></div><ImageUploadGuidance><span>Hotel photo upload can be added through the shared media flow.</span></ImageUploadGuidance></>}</> : <><label className="field-label">Moderator name<input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" /></label><label className="field-label">Email address<input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" /></label><label className="field-label">Assigned {type}<select required value={providerId} disabled={loadingChoices || !providerChoices.length} onChange={(e) => setProviderId(e.target.value)}><option value="">{loadingChoices ? 'Loading providers…' : 'Select an active provider'}</option>{providerChoices.map((provider) => <option key={idOf(provider)} value={idOf(provider)}>{provider.name} · {idOf(provider)}</option>)}</select><small>Only active providers are listed. Exactly one provider assignment is required.</small></label><label className="field-label">Temporary password<input type="text" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Leave blank to generate one" /><small>At least 8 characters. The account must change it at next sign-in.</small></label><div className="form-hint">The generated password is shown once after creation. Share it securely with the moderator.</div></>}
      {error && <div className="form-error" role="alert">{error}</div>}<div className="modal-actions"><button type="button" className="button button-secondary" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={busy || loadingChoices || (mode === 'moderator' && !providerChoices.length) || (mode === 'provider' && type === 'hotel' && !cities.length)}>{busy ? 'Saving…' : mode === 'moderator' ? 'Create moderator' : 'Create profile'}</button></div>
    </form></div></div>;
}
