import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../types.js';

const CSP_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "font-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

/**
 * Applies defensive security headers to every response and disables caching
 * on API and diagnostics endpoints.
 */
export function securityHeadersMiddleware(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next();

    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (!c.res.headers.has('Content-Security-Policy')) {
      c.header('Content-Security-Policy', CSP_POLICY);
    }

    const path = c.req.path;
    if (
      (path.startsWith('/api/') || path === '/diag') &&
      !c.res.headers.has('Cache-Control')
    ) {
      c.header('Cache-Control', 'no-store');
    }
  };
}
