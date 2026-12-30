import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GIG_PLATFORMS,
  closeDatabase,
  createAuthService,
  createLogger,
  openDatabase,
  parseEnvConfig,
} from '../../src/core/index.js';
import type { GigPlatform } from '../../src/core/platformTypes.js';
import { sessionMiddleware } from '../../src/server/middleware/auth.js';
import { csrfOriginMiddleware } from '../../src/server/middleware/csrf.js';
import { createAuthRoutes } from '../../src/server/routes/auth.js';
import { createPlatformsRoutes } from '../../src/server/routes/platforms.js';
import { createShiftsRoutes } from '../../src/server/routes/shifts.js';
import { SESSION_COOKIE_NAME, type AppEnv } from '../../src/server/types.js';

const APP_ORIGIN = 'http://localhost:3000';
const BOOTSTRAP_TOKEN = 'plat-boot-token-123';

function cookieHeader(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(raw);
  return match?.[1] ? `${SESSION_COOKIE_NAME}=${match[1]}` : '';
}

function createTestServer() {
  const { db } = openDatabase(':memory:');
  const logger = createLogger({ level: 'error' });
  const config = parseEnvConfig({
    APP_ORIGIN,
    COOKIE_SECURE: 'false',
    TRUST_PROXY: 'false',
    PORT: '3000',
    DB_PATH: ':memory:',
    LOG_LEVEL: 'error',
    INVITE_BOOTSTRAP_TOKEN: BOOTSTRAP_TOKEN,
  });
  const auth = createAuthService(db, { bootstrapToken: BOOTSTRAP_TOKEN, logger });
  const deps = { config, db, auth, logger, dbStatus: 'ok' as const };

  const app = new Hono<AppEnv>();
  app.use('/api/*', sessionMiddleware(auth));
  app.use('*', csrfOriginMiddleware(config.appOrigin, logger));
  app.route('/api/auth', createAuthRoutes(deps));
  app.route('/api', createPlatformsRoutes(deps));
  app.route('/api', createShiftsRoutes(deps));

  return { app, db, auth };
}

describe('Platforms API', () => {
  it('supports cookie & verified bearer auth, conflict 409, reorder, rename preserving history, and IDOR isolation', async () => {
    const { app, db, auth } = createTestServer();
    try {
      expect((await app.request('/api/platforms')).status).toBe(401);

      const boot = await app.request('/api/auth/bootstrap', {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'driver1',
          password: 'strong-password-123456',
          bootstrapToken: BOOTSTRAP_TOKEN,
        }),
      });
      expect(boot.status).toBe(201);
      const cookie1 = cookieHeader(boot);
      const headers1 = {
        Origin: APP_ORIGIN,
        Cookie: cookie1,
        'Content-Type': 'application/json',
      };

      // Lazy seed on GET
      const listRes = await app.request('/api/platforms', { headers: { Cookie: cookie1 } });
      expect(listRes.status).toBe(200);
      const { platforms } = (await listRes.json()) as { platforms: GigPlatform[] };
      expect(platforms.map((p) => p.name)).toEqual([...DEFAULT_GIG_PLATFORMS]);

      // Bearer auth login + CSRF bypass strictly for verified Bearer
      const bearerRes = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'driver1',
          password: 'strong-password-123456',
          authMode: 'bearer',
        }),
      });
      expect(bearerRes.status).toBe(200);
      const { sessionToken } = (await bearerRes.json()) as { sessionToken: string };
      const bearerHeaders = {
        Origin: 'https://untrusted.example',
        Authorization: `Bearer ${sessionToken}`,
        'Content-Type': 'application/json',
      };

      // Create via Bearer
      const addRes = await app.request('/api/platforms', {
        method: 'POST',
        headers: bearerHeaders,
        body: JSON.stringify({ name: 'Shipt' }),
      });
      expect(addRes.status).toBe(201);
      const { platform: shipt } = (await addRes.json()) as { platform: GigPlatform };

      // Case-insensitive duplicate returns 409
      const dupRes = await app.request('/api/platforms', {
        method: 'POST',
        headers: headers1,
        body: JSON.stringify({ name: 'shipt' }),
      });
      expect(dupRes.status).toBe(409);

      // Cookie with bad Origin rejected by CSRF
      const badCsrf = await app.request('/api/platforms', {
        method: 'POST',
        headers: {
          Origin: 'https://evil.example',
          Cookie: cookie1,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: 'Roadie' }),
      });
      expect(badCsrf.status).toBe(403);

      // Reorder
      const reorderRes = await app.request('/api/platforms/reorder', {
        method: 'POST',
        headers: headers1,
        body: JSON.stringify({ orderedIds: [shipt.id] }),
      });
      expect(reorderRes.status).toBe(200);
      const reordered = (await reorderRes.json()) as { platforms: GigPlatform[] };
      expect(reordered.platforms[0]?.name).toBe('Shipt');

      // Log shift then rename & archive platform — historical shift stays intact
      const shiftRes = await app.request('/api/shifts', {
        method: 'POST',
        headers: headers1,
        body: JSON.stringify({
          shiftDate: '2026-12-20',
          platform: 'Shipt',
          startOdometer: 1000,
          endOdometer: 1040,
          grossCents: 6500,
          tipsCents: 1000,
        }),
      });
      expect(shiftRes.status).toBe(201);
      const { shift } = (await shiftRes.json()) as { shift: { id: string } };

      const patchRes = await app.request(`/api/platforms/${shipt.id}`, {
        method: 'PATCH',
        headers: headers1,
        body: JSON.stringify({ name: 'Shipt Metro', archived: true }),
      });
      expect(patchRes.status).toBe(200);

      const shiftRow = db
        .prepare('SELECT platform FROM shifts WHERE id = ?')
        .get(shift.id) as { platform: string };
      expect(shiftRow.platform).toBe('Shipt');

      // Second user cannot modify driver1's platform
      const adminUser = (await boot.json()) as { user: { id: string } };
      const invite = auth.createInvite(adminUser.user.id);
      const reg2 = await app.request('/api/auth/register', {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'driver2',
          password: 'strong-password-654321',
          inviteToken: invite.token,
        }),
      });
      expect(reg2.status).toBe(201);
      const login2 = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'driver2',
          password: 'strong-password-654321',
        }),
      });
      const cookie2 = cookieHeader(login2);
      const idor = await app.request(`/api/platforms/${shipt.id}`, {
        method: 'PATCH',
        headers: {
          Origin: APP_ORIGIN,
          Cookie: cookie2,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: 'Hijacked' }),
      });
      expect(idor.status).toBe(404);
    } finally {
      closeDatabase(db);
    }
  });
});
