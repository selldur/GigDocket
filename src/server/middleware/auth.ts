import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AuthService } from '../../core/index.js';
import { SESSION_COOKIE_NAME, type AppEnv } from '../types.js';

/** Attaches the verified `AuthenticatedSession` (or `null`) to Hono context. */
export function sessionMiddleware(
  auth: AuthService,
  options?: { readonly readOnly?: boolean },
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE_NAME);
    const verified = token ? auth.verifySession(token, options) : null;
    c.set('session', verified);
    await next();
  };
}

/** Rejects unauthenticated requests with 401 UNAUTHORIZED. */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const session = c.get('session');
  if (!session) {
    return c.json(
      {
        error: 'UNAUTHORIZED',
        message: 'Authentication required',
      },
      401,
    );
  }
  await next();
};

/** Rejects non-admin requests with 403 FORBIDDEN (or 401 if unauthenticated). */
export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const session = c.get('session');
  if (!session) {
    return c.json(
      {
        error: 'UNAUTHORIZED',
        message: 'Authentication required',
      },
      401,
    );
  }
  if (session.user.role !== 'admin') {
    return c.json(
      {
        error: 'FORBIDDEN',
        message: 'Admin access required',
      },
      403,
    );
  }
  await next();
};

/** Writes the HttpOnly, SameSite=Lax (and optional Secure) session cookie. */
export function setSessionCookie(
  c: Context<AppEnv>,
  token: string,
  expiresAtIso: string,
  cookieSecure: boolean,
): void {
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: cookieSecure,
    path: '/',
    expires: new Date(expiresAtIso),
  });
}

/** Clears the session cookie on logout. */
export function clearSessionCookie(
  c: Context<AppEnv>,
  cookieSecure: boolean,
): void {
  deleteCookie(c, SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: cookieSecure,
    path: '/',
  });
}
