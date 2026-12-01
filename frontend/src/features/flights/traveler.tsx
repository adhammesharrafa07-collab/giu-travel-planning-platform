'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { api, ApiRequestError } from '@/lib/api';
import { isAuthenticationError, loginHref } from '@/lib/auth';
import { ErrorText } from './ui';

export function Traveler({ children, returnTo, redirectGuest = false }: { children: ReactNode; returnTo?: string; redirectGuest?: boolean }) {
  const pathname = usePathname();
  const target = returnTo ?? pathname;
  const router = useRouter();
  const [state, setState] = useState<'checking' | 'guest' | 'denied' | 'password' | 'ready' | 'error'>('checking');
  const [error, setError] = useState<unknown>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let ignore = false;
    api.currentUser().then((user) => {
      if (!ignore) setState(user.mustChangePassword ? 'password' : user.role === 'tourist' ? 'ready' : 'denied');
    }, (error) => {
      if (ignore) return;
      if ((error instanceof ApiRequestError && error.status === 401) || isAuthenticationError(error)) {
        setState('guest');
        if (redirectGuest) router.replace(loginHref(target));
      } else {
        setError(error);
        setState('error');
      }
    });
    return () => { ignore = true; };
  }, [target, redirectGuest, router, attempt]);

  if (state === 'ready') return children;
  if (state === 'checking') return <p role="status">Checking your session…</p>;
  return <section className="flight-card flight-stack">
    {state === 'guest' && <><h1>Sign in to continue</h1><p>Use your traveler account to book and manage flights.</p><Link href={loginHref(target)}>Sign in</Link></>}
    {state === 'denied' && <><h1>Traveler account required</h1><Link href="/account">Go to account</Link></>}
    {state === 'password' && <><h1>Update your temporary password</h1><Link href="/account">Go to account</Link></>}
    {state === 'error' && <><h1>Could not check your session</h1><ErrorText error={error} /><button className="flight-button secondary" onClick={() => { setState('checking'); setAttempt((value) => value + 1); }}>Try again</button></>}
  </section>;
}
