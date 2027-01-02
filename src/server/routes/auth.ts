import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { z } from 'zod';
import { AuthError, LEGACY_SESSION_COOKIE_NAME } from '../../core/index.js';
import {
  clearSessionCookie,
  extractBearerToken,
  requireAdmin,
  requireAuth,
  setSessionCookie,
} from '../middleware/auth.js';
import {
  createLoginRateLimiter,
  extractClientIp,
  type LoginRateLimiter,
} from '../middleware/rate-limit.js';
import {
  SESSION_COOKIE_NAME,
  type AppEnv,
  type ServerDependencies,
} from '../types.js';
import { parseJsonBody } from './helpers.js';

const bootstrapBodySchema = z.object({
  username: z.string(),
  password: z.string(),
  bootstrapToken: z.string(),
});

const registerBodySchema = z.object({
  username: z.string(),
  password: z.string(),
  inviteToken: z.string(),
});

const loginBodySchema = z.object({
  username: z.string().min(1).max(128),
  password: z.string().min(1).max(128),
  authMode: z.enum(['cookie', 'bearer']).optional(),
});

const changePasswordBodySchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(1).max(128),
});

/** Creates the invite-only auth routes mounted at `/api/auth`. */
export function createAuthRoutes(deps: ServerDependencies): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const rateLimiter =
    deps.rateLimiter ?? createLoginRateLimiter({ now: deps.now });

  routes.get('/status', (c) => {
    const session = c.get('session');
    return c.json({
      authenticated: session !== null,
      needsBootstrap: deps.auth.countUsers() === 0,
      user: session?.user ?? null,
      ...(session
        ? {
            activeSessionCount: deps.auth.countActiveSessions(session.user.id),
            authMethod: c.get('authMethod'),
          }
        : {}),
    });
  });

  routes.post('/bootstrap', async (c) => {
    const ip = extractClientIp(c.req.raw.headers, deps.config.trustProxy);
    const blocked = enforceRateLimit(c, rateLimiter, `ip:${ip}`, 10);
    if (blocked) return blocked;

    const body = await parseJsonBody(c, bootstrapBodySchema, 'Invalid request body');
    if (!body.ok) return body.response;

    try {
      await deps.auth.bootstrapAdmin(body.data);
      const loginResult = await deps.auth.login({
        username: body.data.username,
        password: body.data.password,
      });
      setSessionCookie(
        c,
        loginResult.sessionToken,
        loginResult.expiresAt,
        deps.config.cookieSecure,
      );
      return c.json({ user: loginResult.user }, 201);
    } catch (err) {
      return handleAuthError(c, err);
    }
  });

  routes.post('/register', async (c) => {
    const ip = extractClientIp(c.req.raw.headers, deps.config.trustProxy);
    const blocked = enforceRateLimit(c, rateLimiter, `ip:${ip}`, 10);
    if (blocked) return blocked;

    const body = await parseJsonBody(c, registerBodySchema, 'Invalid request body');
    if (!body.ok) return body.response;

    try {
      const user = await deps.auth.registerWithInvite(body.data);
      return c.json({ user }, 201);
    } catch (err) {
      return handleAuthError(c, err);
    }
  });

  routes.post('/login', async (c) => {
    const body = await parseJsonBody(
      c,
      loginBodySchema,
      'Username and password are required',
    );
    if (!body.ok) return body.response;

    const ip = extractClientIp(c.req.raw.headers, deps.config.trustProxy);
    const normalizedUser = body.data.username.trim().toLowerCase();
    const ipKey = `ip:${ip}`;
    const userKey = `user:${ip}:${normalizedUser}`;
    const acctKey = `acct:${normalizedUser}`;

    const ipBlocked = enforceRateLimit(c, rateLimiter, ipKey, 10);
    if (ipBlocked) return ipBlocked;

    const userBlocked = enforceRateLimit(c, rateLimiter, userKey);
    if (userBlocked) return userBlocked;

    const acctBlocked = enforceRateLimit(c, rateLimiter, acctKey, 10);
    if (acctBlocked) return acctBlocked;

    try {
      const result = await deps.auth.login(body.data);
      rateLimiter.reset(userKey);
      rateLimiter.reset(acctKey);
      if (body.data.authMode === 'bearer') {
        c.header('Cache-Control', 'no-store');
        return c.json(
          {
            user: result.user,
            sessionToken: result.sessionToken,
            expiresAt: result.expiresAt,
          },
          200,
        );
      }
      setSessionCookie(
        c,
        result.sessionToken,
        result.expiresAt,
        deps.config.cookieSecure,
      );
      return c.json({ user: result.user }, 200);
    } catch (err) {
      return handleAuthError(c, err);
    }
  });

  routes.post('/logout', (c) => {
    if (c.get('authMethod') === 'bearer') {
      const bearerToken = extractBearerToken(c);
      if (bearerToken) {
        deps.auth.logout(bearerToken);
      }
      return c.json({ ok: true }, 200);
    }
    const token =
      getCookie(c, SESSION_COOKIE_NAME) ?? getCookie(c, LEGACY_SESSION_COOKIE_NAME);
    if (token) {
      deps.auth.logout(token);
    }
    clearSessionCookie(c, deps.config.cookieSecure);
    return c.json({ ok: true }, 200);
  });

  routes.post('/change-password', requireAuth, async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json(
        { error: 'UNAUTHORIZED', message: 'Authentication required' },
        401,
      );
    }

    const ip = extractClientIp(c.req.raw.headers, deps.config.trustProxy);
    const pwKey = `pw:${ip}:${session.user.id}`;
    const blocked = enforceRateLimit(c, rateLimiter, pwKey, 5);
    if (blocked) return blocked;

    const body = await parseJsonBody(
      c,
      changePasswordBodySchema,
      'Current and new passwords are required',
    );
    if (!body.ok) return body.response;

    try {
      const result = await deps.auth.changePassword({
        userId: session.user.id,
        currentPassword: body.data.currentPassword,
        newPassword: body.data.newPassword,
        currentSessionIdHash: session.session.idHash,
      });
      rateLimiter.reset(pwKey);
      return c.json(
        { ok: true, revokedOtherSessions: result.revokedOtherSessions },
        200,
      );
    } catch (err) {
      return handleAuthError(c, err);
    }
  });

  routes.post('/logout-all', requireAuth, (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json(
        { error: 'UNAUTHORIZED', message: 'Authentication required' },
        401,
      );
    }

    const revokedSessions = deps.auth.logoutAllSessions(session.user.id);
    if (c.get('authMethod') !== 'bearer') {
      clearSessionCookie(c, deps.config.cookieSecure);
    }
    return c.json({ ok: true, revokedSessions }, 200);
  });

  routes.get('/invites', requireAdmin, (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json(
        { error: 'UNAUTHORIZED', message: 'Authentication required' },
        401,
      );
    }

    const invites = deps.auth.listPendingInvites(session.user.id);
    return c.json({ invites }, 200);
  });

  routes.post('/invites', requireAdmin, (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json(
        { error: 'UNAUTHORIZED', message: 'Authentication required' },
        401,
      );
    }

    const invite = deps.auth.createInvite(session.user.id);
    return c.json({ invite }, 201);
  });

  routes.delete('/invites/:id', requireAdmin, (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json(
        { error: 'UNAUTHORIZED', message: 'Authentication required' },
        401,
      );
    }

    const id = c.req.param('id').trim();
    if (id.length === 0) {
      return c.json(
        { error: 'VALIDATION_ERROR', message: 'Invite ID is required' },
        400,
      );
    }

    const revoked = deps.auth.revokeInvite(session.user.id, id);
    if (!revoked) {
      return c.json(
        { error: 'NOT_FOUND', message: 'Pending invite not found' },
        404,
      );
    }

    return c.json({ revoked: true }, 200);
  });

  return routes;
}

function authErrorStatus(code: AuthError['code']): 400 | 401 | 403 | 409 {
  switch (code) {
    case 'BOOTSTRAP_DISABLED':
    case 'FORBIDDEN':
      return 403;
    case 'BOOTSTRAP_ALREADY_COMPLETE':
    case 'USERNAME_TAKEN':
      return 409;
    case 'INVALID_CREDENTIALS':
      return 401;
    case 'INVALID_INVITE':
    case 'VALIDATION_ERROR':
      return 400;
  }
}

function handleAuthError(c: Context<AppEnv>, err: unknown): Response {
  if (err instanceof AuthError) {
    return c.json(
      { error: err.code, message: err.message },
      authErrorStatus(err.code),
    );
  }
  throw err;
}

function enforceRateLimit(
  c: Context<AppEnv>,
  limiter: LoginRateLimiter,
  key: string,
  maxOverride?: number,
): Response | null {
  const decision = limiter.checkAndConsume(key, maxOverride);
  if (decision.allowed) {
    return null;
  }
  c.header('Retry-After', String(decision.retryAfterSeconds));
  return c.json(
    {
      error: 'RATE_LIMITED',
      message: 'Too many login attempts. Try again later.',
      retryAfterSeconds: decision.retryAfterSeconds,
    },
    429,
  );
}
