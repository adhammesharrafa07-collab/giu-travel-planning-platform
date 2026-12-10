'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AccountFrame } from '@/components/account-frame';
import { api } from '@/lib/api';

export default function VerifyEmailPage() {
  const [message, setMessage] = useState('Verifying your email…');
  const [error, setError] = useState(false);

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('token');
    if (!token) { setMessage('This verification link is missing its token.'); setError(true); return; }
    let active = true;
    api.verifyEmail(token).then(result => { if (active) setMessage(result.message || 'Your email has been verified.'); })
      .catch(cause => { if (active) { setMessage(cause instanceof Error ? cause.message : 'This verification link may have expired.'); setError(true); } });
    return () => { active = false; };
  }, []);

  return <AccountFrame eyebrow="EMAIL VERIFICATION" title={error ? 'We could not verify that link.' : 'Confirming your email.'} description="Email verification helps protect your account and travel bookings." footer={<>Need a new link? <Link href="/register">Create an account</Link></>}>
    <div className={error ? 'account-alert' : 'account-success'} role={error ? 'alert' : 'status'}>{message}</div>
    {!error && <p className="account-form-note"><Link href="/login">Continue to sign in</Link></p>}
  </AccountFrame>;
}
