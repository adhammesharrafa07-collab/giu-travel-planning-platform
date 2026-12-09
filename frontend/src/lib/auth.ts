export function safeReturnTo(candidate?: string | null) {
  if (!candidate?.startsWith('/') || candidate.startsWith('//')) return '';
  try {
    const target = new URL(candidate, 'https://giu-travel.invalid');
    if (target.origin !== 'https://giu-travel.invalid') return '';
    return `${target.pathname}${target.search}${target.hash}`;
  } catch { return ''; }
}

export function loginHref(returnTo?: string) {
  const safePath = safeReturnTo(returnTo);
  const query = new URLSearchParams();
  if (safePath) query.set('returnTo', safePath);
  return `/login${query.size ? `?${query.toString()}` : ''}`;
}

export function registerHref(returnTo?: string) {
  const safePath = safeReturnTo(returnTo);
  return safePath ? `/register?returnTo=${encodeURIComponent(safePath)}` : "/register";
}

export function roleHomePath(role?: string) {
  if (role === 'admin') return '/admin';
  if (role === 'airline_moderator') return '/airline';
  if (role === 'hotel_moderator') return '/hotel';
  return '/account';
}

export function isAuthenticationError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /unauthorized|authentication required|session expired|expired token|invalid or expired|sign in|inactive or suspended/i.test(message);
}
