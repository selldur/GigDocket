import { describe, expect, it } from 'vitest';
import {
  closeDatabase,
  createAuthService,
  createLogger,
  openDatabase,
  parseEnvConfig,
} from '../../src/core/index.js';
import { createApp } from '../../src/server/app.js';
import { SESSION_COOKIE_NAME } from '../../src/server/types.js';

const APP_ORIGIN = 'http://localhost:3000';
const BOOTSTRAP_TOKEN = 'lifecycle-boot-token-123';

function cookieHeader(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(raw);
  return match?.[1] ? `${SESSION_COOKIE_NAME}=${match[1]}` : '';
}

function makeApp() {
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
  const auth = createAuthService(db, {
    bootstrapToken: BOOTSTRAP_TOKEN,
    logger,
  });
  const app = createApp({ config, db, auth, logger, dbStatus: 'ok' });
  return { app, db };
}

describe('Server account lifecycle routes', () => {
  it('manages admin invites, password changes, activeSessionCount, and logout-all', async () => {
    const { app, db } = makeApp();
    try {
      const boot = await app.request('/api/auth/bootstrap', {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'admin1',
          password: 'initial-strong-password-1',
          bootstrapToken: BOOTSTRAP_TOKEN,
        }),
      });
      expect(boot.status).toBe(201);
      const adminCookie1 = cookieHeader(boot);

      // Second admin session
      const login2 = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'admin1',
          password: 'initial-strong-password-1',
        }),
      });
      const adminCookie2 = cookieHeader(login2);

      const status = await app.request('/api/auth/status', {
        headers: { Cookie: adminCookie1 },
      });
      const statusBody = (await status.json()) as { activeSessionCount: number };
      expect(statusBody.activeSessionCount).toBe(2);

      // Create, list, and revoke invite
      const invRes = await app.request('/api/auth/invites', {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: adminCookie1 },
      });
      expect(invRes.status).toBe(201);
      const invBody = (await invRes.json()) as { invite: { id: string; token: string } };

      const listRes = await app.request('/api/auth/invites', {
        headers: { Cookie: adminCookie1 },
      });
      expect(listRes.status).toBe(200);
      expect(((await listRes.json()) as { invites: unknown[] }).invites).toHaveLength(1);

      const revRes = await app.request(`/api/auth/invites/${invBody.invite.id}`, {
        method: 'DELETE',
        headers: { Origin: APP_ORIGIN, Cookie: adminCookie1 },
      });
      expect(revRes.status).toBe(200);

      // Change password keeps current session, revokes other
      const pwRes = await app.request('/api/auth/change-password', {
        method: 'POST',
        headers: {
          Origin: APP_ORIGIN,
          Cookie: adminCookie1,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          currentPassword: 'initial-strong-password-1',
          newPassword: 'updated-strong-password-2',
        }),
      });
      expect(pwRes.status).toBe(200);
      expect((await pwRes.json()) as { revokedOtherSessions: number }).toEqual({
        ok: true,
        revokedOtherSessions: 1,
      });

      const status2 = await app.request('/api/auth/status', {
        headers: { Cookie: adminCookie2 },
      });
      expect(((await status2.json()) as { authenticated: boolean }).authenticated).toBe(
        false,
      );

      // Logout all revokes remaining session
      const outAll = await app.request('/api/auth/logout-all', {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: adminCookie1 },
      });
      expect(outAll.status).toBe(200);
      expect(((await outAll.json()) as { revokedSessions: number }).revokedSessions).toBe(1);
    } finally {
      closeDatabase(db);
    }
  });
});
