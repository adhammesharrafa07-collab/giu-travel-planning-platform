import type { NextFunction, Request, Response } from 'express';

export function checkOrigin(req: Request, res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

  const origin = req.get('origin');
  const frontend = new URL(process.env.FRONTEND_URL ?? 'http://localhost:3000').origin;
  const api = process.env.PUBLIC_API_URL
    ? new URL(process.env.PUBLIC_API_URL).origin
    : 'http://localhost:' + (process.env.PORT ?? 3001);

  // Browsers send Origin on cross-origin writes. Allow non-browser clients
  // and signed Stripe deliveries without Origin or cross-site fetch metadata.
  if (origin ? origin !== frontend && origin !== api : req.get('sec-fetch-site') === 'cross-site') {
    res.status(403).json({ message: 'Request origin is not allowed' });
    return;
  }
  next();
}
