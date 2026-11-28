'use client';

import Link from 'next/link';
import { ApiRequestError } from '@/lib/api';
import { loginHref } from '@/lib/auth';

export function PrivateResourceFeedback({ error, resource, returnTo }: {
  error: unknown;
  resource: 'booking' | 'itinerary';
  returnTo?: string;
}) {
  const apiError = error instanceof ApiRequestError ? error : null;
  const message = error instanceof Error ? error.message : '';
  const needsLogin = apiError?.status === 401 || /authentication required|session expired|invalid or expired token/i.test(message);
  const denied = apiError?.status === 403 || apiError?.status === 404 || /owner may access|not found|private/i.test(message);
  const title = needsLogin ? 'Sign in to continue' : denied ? `${resource[0].toUpperCase()}${resource.slice(1)} unavailable` : `Could not load ${resource}`;
  const detail = needsLogin
    ? `Sign in to check whether this ${resource} is available to your account.`
    : denied
      ? message || `This ${resource} may not exist or may belong to another traveler.`
      : message || `We could not load this ${resource}. Try again.`;

  return <section className="private-resource-feedback" role="status">
    <span className="private-resource-mark" aria-hidden="true">{needsLogin ? '↗' : denied ? '⌑' : '!'}</span>
    <div><h2>{title}</h2><p>{detail}</p>{needsLogin && <Link className="account-button secondary" href={loginHref(returnTo)}>Sign in</Link>}</div>
  </section>;
}
