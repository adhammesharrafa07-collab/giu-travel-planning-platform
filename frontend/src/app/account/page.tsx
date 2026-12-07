'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { api, demoMode, type CurrentUser, type UserProfile } from '@/lib/api';
import { isAuthenticationError, roleHomePath } from '@/lib/auth';

const currencies = ['EGP', 'AED', 'GBP', 'USD', 'EUR', 'JPY', 'SAR'];
const roleNames: Record<string, string> = { tourist: 'Traveler', admin: 'Administrator', airline_moderator: 'Airline moderator', hotel_moderator: 'Hotel moderator' };
const passwordPattern = /^(?=.*[A-Za-z])(?=.*\d).{8,72}$/;

export default function AccountPage() {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileNotice, setProfileNotice] = useState('');
  const [profileError, setProfileError] = useState('');
  const [profileValidation, setProfileValidation] = useState<{ name?: string; phone?: string }>({});
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordNotice, setPasswordNotice] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [passwordValidation, setPasswordValidation] = useState<{ current?: string; next?: string; confirm?: string }>({});
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const [deactivateBusy, setDeactivateBusy] = useState(false);
  const [deactivateError, setDeactivateError] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [forcedPassword, setForcedPassword] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setLoadError('');
    if (new URLSearchParams(window.location.search).get('password') === 'required') {
      setForcedPassword(true); setLoading(false); return;
    }
    try {
      const [current, details] = await Promise.all([api.currentUser(), api.myProfile()]);
      setUser(current); setProfile(details); setName(details.name); setPhone(details.phone ?? '');
      setCurrency(details.preferredCurrency ?? 'USD'); setForcedPassword(Boolean(current.mustChangePassword));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'We could not load your account.';
      if (/must change.*temporary password/i.test(message)) router.replace('/account?password=required');
      else if (isAuthenticationError(error)) router.replace('/login?reason=expired&returnTo=%2Faccount');
      else setLoadError(message);
    } finally { setLoading(false); }
  }, [router]);

  useEffect(() => { void load(); }, [load]);

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setProfileError(''); setProfileNotice('');
    const validation: { name?: string; phone?: string } = {};
    if (name.trim().length < 2 || name.trim().length > 100) validation.name = 'Name must be between 2 and 100 characters.';
    if (phone && !/^\+?[0-9 ()-]{7,30}$/.test(phone)) validation.phone = 'Enter a valid phone number (7-30 characters).';
    setProfileValidation(validation);
    if (Object.keys(validation).length) return;
    setProfileBusy(true);
    try { const saved = await api.updateMyProfile({ name: name.trim(), phone: phone.trim(), preferredCurrency: currency }); setProfile(saved); setName(saved.name); setPhone(saved.phone ?? ''); setCurrency(saved.preferredCurrency ?? 'USD'); setProfileNotice('Your profile has been updated.'); }
    catch (error) { const message = error instanceof Error ? error.message : 'We could not save your profile.'; if (isAuthenticationError(error)) router.replace('/login?reason=expired&returnTo=%2Faccount'); else setProfileError(message); }
    finally { setProfileBusy(false); }
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setPasswordError(''); setPasswordNotice('');
    const validation: { current?: string; next?: string; confirm?: string } = {};
    if (!currentPassword) validation.current = 'Enter your current password.';
    if (!passwordPattern.test(newPassword)) validation.next = 'Use 8-72 characters with at least one letter and one number.';
    if (newPassword !== confirmPassword) validation.confirm = 'The new passwords do not match.';
    if (newPassword && newPassword === currentPassword) validation.next = 'Choose a password different from your current one.';
    setPasswordValidation(validation);
    if (Object.keys(validation).length) return;
    setPasswordBusy(true);
    try { const result = await api.changeMyPassword(currentPassword, newPassword); setPasswordNotice(result.message || 'Password changed. Sign in again with your new password.'); setCurrentPassword(''); setNewPassword(''); setConfirmPassword(''); window.setTimeout(() => router.replace('/login?reason=password-changed'), 1200); }
    catch (error) { const message = error instanceof Error ? error.message : 'We could not change your password.'; if (isAuthenticationError(error)) router.replace('/login?reason=expired&returnTo=%2Faccount'); else if (/current password/i.test(message)) setPasswordValidation(current => ({ ...current, current: message })); else setPasswordError(message); }
    finally { setPasswordBusy(false); }
  }

  async function logout() {
    setLogoutBusy(true);
    try { await api.logoutAccount(); router.replace('/login'); }
    catch (error) { if (isAuthenticationError(error)) router.replace('/login?reason=expired'); else setLoadError(error instanceof Error ? error.message : 'Could not sign out. Check your connection and try again.'); }
    finally { setLogoutBusy(false); }
  }

  async function deactivate() {
    setDeactivateBusy(true); setDeactivateError('');
    try { await api.deactivateMyAccount(); router.replace('/login?reason=deactivated'); }
    catch (error) { const message = error instanceof Error ? error.message : 'We could not deactivate your account.'; if (isAuthenticationError(error)) router.replace('/login?reason=expired&returnTo=%2Faccount'); else setDeactivateError(message); }
    finally { setDeactivateBusy(false); }
  }

  if (loading) return <main className="account-workspace"><div className="account-loading"><i className="account-spinner"/>Loading your account…</div></main>;
  if (!user && !loadError && !forcedPassword) return <main className="account-workspace"><div className="account-loading"><i className="account-spinner"/>Returning to sign in…</div></main>;
  if (loadError && !user) return <main className="account-workspace"><section className="account-panel account-error-panel"><span className="account-kicker">ACCOUNT</span><h1>We couldn’t load your account.</h1><p>{loadError}</p><button className="account-button secondary" onClick={() => void load()}>Try again</button><Link href="/login">Back to sign in</Link></section></main>;

  return <main className="account-workspace">
    <header className="account-topbar"><Link className="account-brand compact-brand" href="/"><span className="account-brand-mark">✦</span><span><b>GIU Travel</b><small>YOUR ACCOUNT</small></span></Link><div className="account-top-actions">{user?.role === "tourist" && <><Link href="/flights">Find flights</Link><Link href="/flights/bookings">My flights</Link><Link href="/itineraries">My itineraries</Link></>}<span className="account-role-chip">{roleNames[user?.role ?? ''] ?? 'Member'}</span><button className="account-button secondary" onClick={() => void logout()} disabled={logoutBusy}>{logoutBusy ? 'Signing out…' : 'Sign out'}</button></div></header>
    <div className="account-workspace-inner">
      <div className="account-page-title"><div><span className="account-kicker">PERSONAL DETAILS</span><h1>Your account</h1><p>Manage your profile, security, and account status.</p></div>{user?.role && user.role !== 'tourist' && <Link className="account-back-link" href={roleHomePath(user.role)}>← {user.role === 'admin' ? 'Admin workspace' : 'Provider workspace'}</Link>}</div>
      {forcedPassword && <section className="account-required-banner"><span>!</span><div><b>Set a new password to continue</b><p>An administrator gave you a temporary password. Change it now to secure your account.</p></div></section>}
      {loadError && <div className="account-alert" role="alert">{loadError}</div>}

      {!forcedPassword && <section className="account-panel">
        <div className="account-panel-heading"><span className="account-panel-icon">♙</span><div><h2>Profile information</h2><p>Keep your personal details and currency preference up to date.</p></div></div>
        <form className="account-panel-form" onSubmit={saveProfile}>
          <div className="account-form-grid"><label className="account-field">Full name<input autoComplete="name" value={name} onChange={e => { setName(e.target.value); setProfileValidation(current => ({ ...current, name: undefined })); }} aria-invalid={Boolean(profileValidation.name)} aria-describedby={profileValidation.name ? 'profile-name-error' : undefined} required />{profileValidation.name && <small id="profile-name-error" className="field-error">{profileValidation.name}</small>}</label><label className="account-field">Email address<input value={profile?.email ?? ''} readOnly aria-readonly="true" /><small>Email changes are handled by the platform administrator.</small></label><label className="account-field">Phone number <span className="field-optional">Optional</span><input type="tel" autoComplete="tel" value={phone} onChange={e => { setPhone(e.target.value); setProfileValidation(current => ({ ...current, phone: undefined })); }} aria-invalid={Boolean(profileValidation.phone)} aria-describedby={profileValidation.phone ? 'profile-phone-error' : undefined} placeholder="+20 100 000 0000" /><small>Use 7-30 digits, spaces, parentheses, or hyphens.</small>{profileValidation.phone && <small id="profile-phone-error" className="field-error">{profileValidation.phone}</small>}</label><label className="account-field">Preferred currency<select value={currency} onChange={e => setCurrency(e.target.value)}>{currencies.map(code => <option key={code} value={code}>{code}</option>)}</select><small>Used to display your itinerary budgets.</small></label></div>
          {profileError && <div className="account-alert" role="alert">{profileError}</div>}{profileNotice && <div className="account-success" role="status">{profileNotice}</div>}
          <div className="account-form-actions"><button className="account-submit inline-submit" type="submit" disabled={profileBusy}>{profileBusy ? 'Saving…' : 'Save changes'}</button></div>
        </form>
      </section>}

      <section className={`account-panel ${forcedPassword ? 'password-required-panel' : ''}`}>
        <div className="account-panel-heading"><span className="account-panel-icon">⌑</span><div><h2>{forcedPassword ? 'Choose a new password' : 'Password & security'}</h2><p>{forcedPassword ? 'Your temporary password must be replaced before you can continue.' : 'Change your password regularly to keep your account secure.'}</p></div></div>
        <form className="account-panel-form" onSubmit={changePassword}>
          <div className="account-form-grid password-grid"><label className="account-field">Current password<input type="password" autoComplete="current-password" value={currentPassword} aria-invalid={Boolean(passwordValidation.current)} aria-describedby={passwordValidation.current ? 'password-current-error' : undefined} onChange={e => { setCurrentPassword(e.target.value); setPasswordValidation(current => ({ ...current, current: undefined })); }} required />{passwordValidation.current && <small id="password-current-error" className="field-error">{passwordValidation.current}</small>}</label><span className="grid-spacer"/><label className="account-field">New password<input type="password" autoComplete="new-password" value={newPassword} aria-invalid={Boolean(passwordValidation.next)} aria-describedby={passwordValidation.next ? 'password-next-help password-next-error' : 'password-next-help'} onChange={e => { setNewPassword(e.target.value); setPasswordValidation(current => ({ ...current, next: undefined })); }} required /><small id="password-next-help">8-72 characters, including a letter and a number.</small>{passwordValidation.next && <small id="password-next-error" className="field-error">{passwordValidation.next}</small>}</label><label className="account-field">Confirm new password<input type="password" autoComplete="new-password" value={confirmPassword} aria-invalid={Boolean(passwordValidation.confirm)} aria-describedby={passwordValidation.confirm ? 'password-confirm-error' : undefined} onChange={e => { setConfirmPassword(e.target.value); setPasswordValidation(current => ({ ...current, confirm: undefined })); }} required />{passwordValidation.confirm && <small id="password-confirm-error" className="field-error">{passwordValidation.confirm}</small>}</label></div>
          {passwordError && <div className="account-alert" role="alert">{passwordError}</div>}{passwordNotice && <div className="account-success" role="status">{passwordNotice}</div>}
          <div className="account-form-actions"><button className="account-submit inline-submit" type="submit" disabled={passwordBusy}>{passwordBusy ? 'Updating…' : forcedPassword ? 'Set new password' : 'Update password'}</button></div>
        </form>
      </section>

      {!forcedPassword && <section className="account-panel account-danger-panel">
        <div className="account-panel-heading"><span className="account-panel-icon danger-icon">!</span><div><h2>Deactivate account</h2><p>Deactivate your traveler account and sign out of all sessions.</p></div></div>
        <div className="account-danger-copy"><p>Upcoming confirmed bookings must be completed or cancelled before your account can be deactivated. Your public contributions will follow the platform’s deleted-user attribution rules.</p><button className="account-button danger" onClick={() => { setDeactivateError(''); setDeactivateOpen(true); }}>Deactivate my account</button></div>
        {deactivateError && <div className="account-alert" role="alert">{deactivateError}</div>}
      </section>}
      <footer className="account-workspace-footer"><span>Signed in as <b>{profile?.email}</b></span>{demoMode && <span className="account-demo-badge">PREVIEW MODE</span>}</footer>
    </div>
    {deactivateOpen && <div className="account-modal-backdrop" role="presentation"><section className="account-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="deactivate-title"><span className="account-modal-warning">!</span><h2 id="deactivate-title">Deactivate this account?</h2><p>You will be signed out, and you will not be able to sign in again. The platform will block deactivation if you have upcoming confirmed bookings.</p><div className="account-modal-actions"><button className="account-button secondary" onClick={() => setDeactivateOpen(false)} disabled={deactivateBusy}>Keep my account</button><button className="account-button danger" onClick={() => void deactivate()} disabled={deactivateBusy}>{deactivateBusy ? 'Deactivating…' : 'Confirm deactivation'}</button></div></section></div>}
  </main>;
}
