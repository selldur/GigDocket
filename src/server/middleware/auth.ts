import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AuthService } from '../../core/index.js';
import { LEGACY_SESSION_COOKIE_NAME } from '../../core/index.js';
import { SESSION_COOKIE_NAME, type AppEnv } from '../types.js';

const BEARER_HEADER_RE = /^Bearer\s+(\S+)$/i;

/** Extracts the opaque token from an `Authorization: Bearer <token>` header, if well-formed. */
export function extractBearerToken(c: Context<AppEnv>): string | null {
  const raw = c.req.header('authorization');
  if (!raw) return null;
  const match = BEARER_HEADER_RE.exec(raw.trim());
  return match?.[1] ?? null;
}

/**
 * Attaches the verified `AuthenticatedSession` and `authMethod` to Hono context.
 * Strict single-auth rule: if an `Authorization` header is present, only Bearer
 * verification runs (never falling back to a browser session cookie).
 * Accepts an AuthService or a getter so a backup restore can rebind the live
 * data layer without rebuilding the app.
 */
export function sessionMiddleware(
  auth: AuthService | (() => AuthService),
  options?: { readonly readOnly?: boolean },
): MiddlewareHandler<AppEnv> {
  const resolveAuth = (): AuthService =>
    typeof auth === 'function' ? (auth as () => AuthService)() : auth;
  return async (c, next) => {
    const hasAuthHeader = c.req.header('authorization') !== undefined;
    if (hasAuthHeader) {
      const bearerToken = extractBearerToken(c);
      const verified = bearerToken ? resolveAuth().verifySession(bearerToken, options) : null;
      c.set('session', verified);
      c.set('authMethod', verified ? 'bearer' : null);
      await next();
      return;
    }

    const cookieToken =
      getCookie(c, SESSION_COOKIE_NAME) ?? getCookie(c, LEGACY_SESSION_COOKIE_NAME);
    const verified = cookieToken ? resolveAuth().verifySession(cookieToken, options) : null;
    c.set('session', verified);
    c.set('authMethod', verified ? 'cookie' : null);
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

/** Writes the HttpOnly, SameSite=Lax (and optional Secure) session cookie and clears the legacy cookie. */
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
  deleteCookie(c, LEGACY_SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: cookieSecure,
    path: '/',
  });
}

/** Clears both current and legacy session cookies on logout. */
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
  deleteCookie(c, LEGACY_SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: cookieSecure,
    path: '/',
  });
}
