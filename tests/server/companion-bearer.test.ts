import { afterEach, describe, expect, it } from 'vitest';
import {
  closeDatabase,
  createAuthService,
  createLogger,
  openDatabase,
  scrubSensitiveText,
} from '../../src/core/index.js';
import { createApp } from '../../src/server/app.js';
import { createLoginRateLimiter } from '../../src/server/middleware/rate-limit.js';

const ORIGIN = 'https://gigdocket.example.test';
const BOOTSTRAP = 'companion-bootstrap-secret-1234';
const PASSWORD = 'driver-strong-password-123';

function createTestServer() {
  const { db } = openDatabase(':memory:');
  const logger = createLogger({ level: 'error' });
  const auth = createAuthService(db, {
    bootstrapToken: BOOTSTRAP,
    logger,
  });
  const app = createApp({
    config: {
      appOrigin: ORIGIN,
      cookieSecure: true,
      trustProxy: false,
      port: 3000,
      dbPath: ':memory:',
      logLevel: 'error',
      inviteBootstrapToken: BOOTSTRAP,
    },
    db,
    auth,
    logger,
    dbStatus: 'ok',
    rateLimiter: createLoginRateLimiter({ maxAttempts: 100 }),
  });

  return { db, auth, app };
}

function extractCookiePair(setCookie: string | null): string {
  if (!setCookie) throw new Error('Expected Set-Cookie header');
  const pair = setCookie.split(';')[0]?.trim();
  if (!pair) throw new Error('Malformed Set-Cookie header');
  return pair;
}

describe('Companion API: opt-in Bearer session auth & strict CSRF bypass', () => {
  const openDbs: ReturnType<typeof openDatabase>['db'][] = [];

  afterEach(() => {
    while (openDbs.length > 0) {
      const db = openDbs.pop();
      if (db) closeDatabase(db);
    }
  });

  it('supports opt-in bearer login without Set-Cookie, keeps cookie login unchanged, and enforces strict CSRF bypass', async () => {
    const { db, auth, app } = createTestServer();
    openDbs.push(db);

    await auth.bootstrapAdmin({
      username: 'driver_ios',
      password: PASSWORD,
      bootstrapToken: BOOTSTRAP,
    });

    // 1. Default cookie login returns { user } only and sets HttpOnly cookie.
    const cookieLoginRes = await app.request(`${ORIGIN}/api/auth/login`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ username: 'driver_ios', password: PASSWORD }),
    });
    expect(cookieLoginRes.status).toBe(200);
    const cookiePair = extractCookiePair(cookieLoginRes.headers.get('set-cookie'));
    const cookieLoginBody = (await cookieLoginRes.json()) as Record<string, unknown>;
    expect(cookieLoginBody.sessionToken).toBeUndefined();
    expect(cookieLoginBody.user).toBeDefined();

    // 2. Opt-in bearer login returns { user, sessionToken, expiresAt }, no Set-Cookie, Cache-Control: no-store.
    const bearerLoginRes = await app.request(`${ORIGIN}/api/auth/login`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        username: 'driver_ios',
        password: PASSWORD,
        authMode: 'bearer',
      }),
    });
    expect(bearerLoginRes.status).toBe(200);
    expect(bearerLoginRes.headers.get('set-cookie')).toBeNull();
    expect(bearerLoginRes.headers.get('cache-control')).toBe('no-store');
    const bearerBody = (await bearerLoginRes.json()) as {
      user: { username: string };
      sessionToken: string;
      expiresAt: string;
    };
    expect(typeof bearerBody.sessionToken).toBe('string');
    expect(bearerBody.sessionToken.length).toBeGreaterThan(20);
    expect(typeof bearerBody.expiresAt).toBe('string');
    const token = bearerBody.sessionToken;

    // 3. GET /api/auth/status reports authMethod: 'bearer' and /diag works.
    const statusRes = await app.request(`${ORIGIN}/api/auth/status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toMatchObject({
      authenticated: true,
      authMethod: 'bearer',
      activeSessionCount: 2,
    });

    const diagRes = await app.request(`${ORIGIN}/diag`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(diagRes.status).toBe(200);

    // 4. Verified Bearer bypasses Origin/Referer CSRF on POST/PATCH/DELETE /api/shifts/active.
    const startRes = await app.request(`${ORIGIN}/api/shifts/active`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ startOdometer: 1000 }),
    });
    expect(startRes.status).toBe(201);
    expect(await startRes.json()).toMatchObject({
      activeShift: { startOdometer: 1000, stopsCount: null },
    });

    // Verified Bearer STILL enforces Content-Type: application/json (415).
    const wrongCtRes = await app.request(`${ORIGIN}/api/shifts/active`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'text/plain',
      },
      body: JSON.stringify({ stopsDelta: 1 }),
    });
    expect(wrongCtRes.status).toBe(415);

    const inc1 = await app.request(`${ORIGIN}/api/shifts/active`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ stopsDelta: 1 }),
    });
    expect(inc1.status).toBe(200);
    expect(await inc1.json()).toMatchObject({ activeShift: { stopsCount: 1 } });

    const decBelowZero = await app.request(`${ORIGIN}/api/shifts/active`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ stopsDelta: -5 }),
    });
    expect(decBelowZero.status).toBe(400);

    const setStops = await app.request(`${ORIGIN}/api/shifts/active`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ stopsCount: 4 }),
    });
    expect(setStops.status).toBe(200);
    expect(await setStops.json()).toMatchObject({ activeShift: { stopsCount: 4 } });

    const endRes = await app.request(`${ORIGIN}/api/shifts/active/end`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        endOdometer: 1025,
        platform: 'Uber',
        grossCents: 5500,
      }),
    });
    expect(endRes.status).toBe(201);
    expect(await endRes.json()).toMatchObject({
      shift: { stopsCount: 4, startOdometer: 1000, endOdometer: 1025 },
    });

    // 5. Unverified / malformed Bearer NEVER bypasses Origin CSRF.
    const badBearerNoOrigin = await app.request(`${ORIGIN}/api/shifts/active`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer invalid-token-123456',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ startOdometer: 1025 }),
    });
    expect(badBearerNoOrigin.status).toBe(403);
    expect(await badBearerNoOrigin.json()).toMatchObject({ error: 'FORBIDDEN_ORIGIN' });

    const malformedBearerNoOrigin = await app.request(`${ORIGIN}/api/shifts/active`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ startOdometer: 1025 }),
    });
    expect(malformedBearerNoOrigin.status).toBe(403);

    // 6. Dual auth (valid cookie + invalid Bearer) NEVER falls back to cookie.
    const dualGetRes = await app.request(`${ORIGIN}/api/auth/status`, {
      headers: {
        Cookie: cookiePair,
        Authorization: 'Bearer bogus-token',
      },
    });
    expect(dualGetRes.status).toBe(200);
    expect(await dualGetRes.json()).toMatchObject({
      authenticated: false,
      user: null,
    });

    const dualPostRes = await app.request(`${ORIGIN}/api/shifts/active`, {
      method: 'POST',
      headers: {
        Cookie: cookiePair,
        Authorization: 'Bearer bogus-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ startOdometer: 1025 }),
    });
    expect(dualPostRes.status).toBe(403);

    // 7. Cookie auth without Origin or wrong Origin remains blocked (403).
    const cookieNoOrigin = await app.request(`${ORIGIN}/api/shifts/active`, {
      method: 'POST',
      headers: {
        Cookie: cookiePair,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ startOdometer: 1025 }),
    });
    expect(cookieNoOrigin.status).toBe(403);

    // 8. Bearer change-password keeps Bearer alive while revoking cookie session.
    const pwRes = await app.request(`${ORIGIN}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        currentPassword: PASSWORD,
        newPassword: 'driver-new-strong-password-456',
      }),
    });
    expect(pwRes.status).toBe(200);
    expect(await pwRes.json()).toMatchObject({ ok: true, revokedOtherSessions: 1 });

    const cookieAfterPw = await app.request(`${ORIGIN}/api/auth/status`, {
      headers: { Cookie: cookiePair },
    });
    expect(await cookieAfterPw.json()).toMatchObject({ authenticated: false });

    const bearerAfterPw = await app.request(`${ORIGIN}/api/auth/status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(await bearerAfterPw.json()).toMatchObject({ authenticated: true });

    // 9. Bearer logout revokes Bearer session without emitting Set-Cookie.
    const logoutRes = await app.request(`${ORIGIN}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get('set-cookie')).toBeNull();

    const afterLogout = await app.request(`${ORIGIN}/api/auth/status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(await afterLogout.json()).toMatchObject({ authenticated: false });

    // 10. Scrubber redacts Authorization: Bearer tokens.
    const scrubbed = scrubSensitiveText(`Authorization: Bearer ${token}`);
    expect(scrubbed).not.toContain(token);
    expect(scrubbed).toContain('[REDACTED_SECRET]');
  });
});
