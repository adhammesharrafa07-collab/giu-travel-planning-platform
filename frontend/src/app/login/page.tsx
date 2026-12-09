'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { AccountFrame } from '@/components/account-frame';
import { api, demoMode, type CurrentUser } from '@/lib/api';
import { registerHref, roleHomePath, safeReturnTo } from '@/lib/auth';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [returnTo, setReturnTo] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setReturnTo(safeReturnTo(params.get('returnTo')));
    if (params.get('reason') === 'expired') setNotice('Your session expired after a period of inactivity. Sign in to continue.');
    if (params.get('reason') === 'password-changed') setNotice('Your password has changed. Sign in again with your new password.');
    if (params.get('reason') === 'deactivated') setNotice('Your account has been deactivated. You have been signed out.');
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setBusy(true);
    try {
      const result = await api.loginAccount(email.trim(), password);
      const user = (result as { user?: CurrentUser }).user;
      const destination = user?.mustChangePassword
        ? '/account?password=required'
        : user?.role === 'tourist' && returnTo
          ? returnTo
          : roleHomePath(user?.role);
      router.replace(destination);
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (/too many failed|15 minutes|locked/i.test(message)) setError('This account is temporarily locked after five failed attempts. Please wait 15 minutes before trying again.');
      else if (/suspended/i.test(message)) setError('This account has been suspended. Please contact the platform administrator for help.');
      else if (/no longer active|deactivated/i.test(message)) setError('This account is no longer active. Contact the platform administrator for help.');
      else if (/invalid email or password|invalid credentials|unauthorized/i.test(message)) setError('The email or password is incorrect. Check your details and try again.');
      else setError(message || 'We could not sign you in. Please try again.');
    } finally { setBusy(false); }
  }

  return <AccountFrame eyebrow="WELCOME BACK" title="Good to see you." description="Sign in to pick up your travel plans and account details." footer={<>New to GIU Travel? <Link href={registerHref(returnTo)}>Create an account</Link></>}>
    {notice && <div className="account-notice" role="status">{notice}</div>}
    {demoMode && <div className="account-demo-note"><span>✦</span><p><b>Preview sign-ins</b><br />Use <code>mariam.hassan@example.com</code>, <code>admin@giu.edu.eg</code>, or <code>omar.nabil@example.com</code> / <code>youssef.adel@example.com</code>. Enter any password to preview a role.</p></div>}
    {error && <div className="account-alert" role="alert"><b>Sign-in unsuccessful</b><span>{error}</span></div>}
    <form className="account-form" onSubmit={submit}>
      <label className="account-field">Email address<input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" /></label>
      <label className="account-field">Password<input type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter your password" /></label>
      <button className="account-submit" type="submit" disabled={busy}>{busy ? <><i className="account-spinner"/>Signing in…</> : <>Sign in <span>↗</span></>}</button>
    </form>
    <p className="account-form-note">Forgotten password? Contact an administrator for a temporary password reset.</p>
  </AccountFrame>;
}
