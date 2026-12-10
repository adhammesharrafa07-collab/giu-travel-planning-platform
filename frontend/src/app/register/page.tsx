'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { AccountFrame } from '@/components/account-frame';
import { api, demoMode } from '@/lib/api';
import { loginHref, safeReturnTo } from '@/lib/auth';

type Fields = { name?: string; email?: string; password?: string; acceptedTerms?: string };

export default function RegisterPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [errors, setErrors] = useState<Fields>({});
  const [serverError, setServerError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const [returnTo, setReturnTo] = useState('');

  useEffect(() => {
    setReturnTo(safeReturnTo(new URLSearchParams(window.location.search).get('returnTo')));
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setServerError(''); setSuccess('');
    const next: Fields = {};
    if (name.trim().length < 2 || name.trim().length > 100) next.name = 'Enter a name between 2 and 100 characters.';
    if (email.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) next.email = 'Enter a valid email address (up to 254 characters).';
    if (password.length < 8 || password.length > 72 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) next.password = 'Use 8–72 characters with at least one letter and one number.';
    if (!acceptedTerms) next.acceptedTerms = 'You need to accept the terms and privacy notice to create an account.';
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      const result = await api.registerAccount({ name: name.trim(), email: email.trim(), password, acceptedTerms: true });
      setSuccess(result.emailVerified === false ? 'Your account was created. Check your email for a verification link before signing in.' : 'Your account is ready. Sign in to continue.'); setPassword('');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'We could not create your account. Try again.';
      if (/email is already registered|email.*already/i.test(message)) setErrors({ email: 'An account already uses this email. Sign in or use another address.' });
      else if (/password/i.test(message)) setErrors({ password: message });
      else setServerError(message);
    } finally { setBusy(false); }
  }

  return <AccountFrame eyebrow="CREATE YOUR ACCOUNT" title="Start planning." description="Create a traveler account to save your plans and manage your trips." footer={<>Already have an account? <Link href={loginHref(returnTo)}>Sign in</Link></>}>
    {demoMode && <div className="account-demo-note"><span>✦</span><p><b>Preview mode</b><br />Registration is saved in memory for this browser session.</p></div>}
    {serverError && <div className="account-alert" role="alert">{serverError}</div>}
    {success && <div className="account-success" role="status">{success} <Link href={loginHref(returnTo)}>Go to sign in →</Link></div>}
    <form className="account-form" onSubmit={submit} noValidate>
      <label className="account-field">Full name<input autoComplete="name" value={name} onChange={e => setName(e.target.value)} aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? 'register-name-error' : undefined} placeholder="e.g. Salma Hassan" />{errors.name && <small id="register-name-error" className="field-error">{errors.name}</small>}</label>
      <label className="account-field">Email address<input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'register-email-error' : undefined} placeholder="you@example.com" />{errors.email && <small id="register-email-error" className="field-error">{errors.email}</small>}</label>
      <label className="account-field">Password<input type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} aria-invalid={Boolean(errors.password)} aria-describedby={errors.password ? 'register-password-help register-password-error' : 'register-password-help'} placeholder="Create a strong password" /><small id="register-password-help" className="field-hint">8-72 characters, including a letter and a number.</small>{errors.password && <small id="register-password-error" className="field-error">{errors.password}</small>}</label>
      <label className="account-consent"><input type="checkbox" checked={acceptedTerms} onChange={e => setAcceptedTerms(e.target.checked)} aria-invalid={Boolean(errors.acceptedTerms)} /><span>I agree to the platform terms and privacy notice.</span></label>
      {errors.acceptedTerms && <small className="field-error consent-error">{errors.acceptedTerms}</small>}
      <button className="account-submit" type="submit" disabled={busy}>{busy ? <><i className="account-spinner"/>Creating account…</> : <>Create account <span>↗</span></>}</button>
    </form>
  </AccountFrame>;
}
