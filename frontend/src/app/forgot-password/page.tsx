'use client';

import { useState, type FormEvent } from 'react';
import { AccountFrame } from '@/components/account-frame';
import { api } from '@/lib/api';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    try { await api.requestPasswordReset(email.trim()); setSent(true); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'We could not process that request. Try again.'); }
    finally { setBusy(false); }
  }

  return <AccountFrame eyebrow="ACCOUNT RECOVERY" title="Reset your password." description="Enter the email address on your account. If it’s registered, we’ll send a secure reset link." footer={<>Remembered it? <a href="/login">Sign in</a></>}>
    {error && <div className="account-alert" role="alert">{error}</div>}
    {sent ? <div className="account-success" role="status">If the email is registered, password reset instructions have been sent. Check your inbox and spam folder.</div> : <form className="account-form" onSubmit={submit}>
      <label className="account-field">Email address<input type="email" autoComplete="email" maxLength={254} required value={email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com" /></label>
      <button className="account-submit" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'} <span>↗</span></button>
    </form>}
  </AccountFrame>;
}
