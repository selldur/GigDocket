import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LEGACY_SESSION_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  closeDatabase,
  createAuthService,
  createLogger,
  openDatabase,
  parseEnvConfig,
} from '../../src/core/index.js';
import { createApp } from '../../src/server/app.js';

const APP_ORIGIN = 'http://localhost:3000';
const BOOTSTRAP = 'legacy-cookie-test-bootstrap';

describe('Dual session cookie compatibility (gigdocket_session -> hivedocket_session)', () => {
  it('accepts legacy gigdocket_session, sets hivedocket_session on login, and clears both on logout', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hivedocket-cookie-'));
    const { db } = openDatabase(path.join(tmpDir, 'hivedocket.db'));
    try {
      const logger = createLogger({ level: 'error' });
      const config = parseEnvConfig({
        APP_ORIGIN,
        COOKIE_SECURE: 'false',
        TRUST_PROXY: 'false',
        PORT: '3000',
        DB_PATH: path.join(tmpDir, 'hivedocket.db'),
        LOG_LEVEL: 'error',
        INVITE_BOOTSTRAP_TOKEN: BOOTSTRAP,
      });
      const auth = createAuthService(db, { bootstrapToken: BOOTSTRAP, logger });
      const app = createApp({ config, db, auth, logger, dbStatus: 'ok' });

      await auth.bootstrapAdmin({
        username: 'driver1',
        password: 'driver-strong-password-1',
        bootstrapToken: BOOTSTRAP,
      });

      const loginRes = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'driver1', password: 'driver-strong-password-1' }),
      });
      expect(loginRes.status).toBe(200);
      const setCookies = loginRes.headers.getSetCookie();
      const newCookieHeader = setCookies.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
      expect(newCookieHeader).toBeDefined();
      expect(setCookies.some((c) => c.startsWith(`${LEGACY_SESSION_COOKIE_NAME}=;`))).toBe(true);

      const token = newCookieHeader!.split(';')[0]!.split('=')[1]!;
      // Legacy cookie name must still authenticate existing v1.x browsers.
      const legacyStatus = await app.request('/api/auth/status', {
        headers: { Cookie: `${LEGACY_SESSION_COOKIE_NAME}=${token}` },
      });
      expect(legacyStatus.status).toBe(200);
      const legacyBody = (await legacyStatus.json()) as { user: { username: string } | null };
      expect(legacyBody.user?.username).toBe('driver1');

      const logoutRes = await app.request('/api/auth/logout', {
        method: 'POST',
        headers: {
          Origin: APP_ORIGIN,
          Cookie: `${LEGACY_SESSION_COOKIE_NAME}=${token}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      });
      expect(logoutRes.status).toBe(200);
      const logoutCookies = logoutRes.headers.getSetCookie();
      expect(logoutCookies.some((c) => c.startsWith(`${SESSION_COOKIE_NAME}=;`))).toBe(true);
      expect(logoutCookies.some((c) => c.startsWith(`${LEGACY_SESSION_COOKIE_NAME}=;`))).toBe(true);

      // Server-side session row must actually be revoked after legacy-cookie logout.
      const afterLogout = await app.request('/api/auth/status', {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${token}` },
      });
      expect(afterLogout.status).toBe(200);
      expect(((await afterLogout.json()) as { user: unknown }).user).toBeNull();
    } finally {
      closeDatabase(db);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
