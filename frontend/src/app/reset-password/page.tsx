'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { AccountFrame } from '@/components/account-frame';
import { api, demoMode } from '@/lib/api';

const passwordPattern = /^(?=.*[A-Za-z])(?=.*\d).{8,72}$/;

export default function ResetPasswordPage() {
  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { setToken(new URLSearchParams(window.location.search).get('token') ?? ''); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError('');
    if (!token) { setError('This reset link is missing its token. Request a new one.'); return; }
    if (!passwordPattern.test(password)) { setError('Use 8–72 characters with at least one letter and one number.'); return; }
    if (password !== confirm) { setError('The passwords do not match.'); return; }
    setBusy(true);
    try { await api.completePasswordReset(token, password); setDone(true); setPassword(''); setConfirm(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'This link may have expired. Request a new reset link.'); }
    finally { setBusy(false); }
  }

  return <AccountFrame eyebrow="ACCOUNT RECOVERY" title="Choose a new password." description="Reset links expire after 30 minutes and can only be used once." footer={<>Back to <Link href="/login">sign in</Link></>}>
    {error && <div className="account-alert" role="alert">{error}</div>}
    {!token && !done && <div className="account-notice" role="status">Open the secure reset link from your email, or <Link href="/forgot-password">request a new one</Link>.</div>}
    {done ? <div className="account-success" role="status">Your password has been changed. <Link href="/login">Sign in with your new password.</Link></div> : <form className="account-form" onSubmit={submit}>
      <label className="account-field">New password<input type="password" autoComplete="new-password" minLength={8} maxLength={72} required value={password} onChange={event => setPassword(event.target.value)} /><small>Use 8–72 characters with at least one letter and one number.</small></label>
      <label className="account-field">Confirm new password<input type="password" autoComplete="new-password" minLength={8} maxLength={72} required value={confirm} onChange={event => setConfirm(event.target.value)} /></label>
      <button className="account-submit" type="submit" disabled={busy || !token}>{busy ? 'Saving…' : 'Change password'} <span>↗</span></button>
      {demoMode && <small className="account-form-note">Password reset requires a configured email service.</small>}
    </form>}
  </AccountFrame>;
}
