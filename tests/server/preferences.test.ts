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
const BOOTSTRAP_TOKEN = 'prefs-boot-token-123';

function cookieHeader(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(raw);
  return match?.[1] ? `${SESSION_COOKIE_NAME}=${match[1]}` : '';
}

describe('Preferences API', () => {
  it('returns defaults, merges partial updates, clears with null, and rejects invalid input', async () => {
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
    const app = createApp({ config, db, auth, logger, dbStatus: 'ok' });

    try {
      const unauth = await app.request('/api/preferences');
      expect(unauth.status).toBe(401);

      const boot = await app.request('/api/auth/bootstrap', {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'driver1',
          password: 'strong-password-123456',
          bootstrapToken: BOOTSTRAP_TOKEN,
        }),
      });
      const cookie = cookieHeader(boot);
      const headers = {
        Origin: APP_ORIGIN,
        Cookie: cookie,
        'Content-Type': 'application/json',
      };

      const initial = await app.request('/api/preferences', {
        headers: { Cookie: cookie },
      });
      expect(initial.status).toBe(200);
      expect(await initial.json()).toEqual({
        preferences: {
          goalEnabled: false,
          dailyGoalCents: null,
          weeklyGoalCents: null,
          goalBasis: 'income',
          weekStartDay: 'mon',
          updatedAt: null,
        },
      });

      const patched = await app.request('/api/preferences', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          goalEnabled: true,
          dailyGoalCents: 15000,
          goalBasis: 'net',
          weekStartDay: 'sun',
        }),
      });
      expect(patched.status).toBe(200);
      const body1 = (await patched.json()) as {
        preferences: {
          goalEnabled: boolean;
          dailyGoalCents: number | null;
          goalBasis: string;
          weekStartDay: string;
        };
      };
      expect(body1.preferences.goalEnabled).toBe(true);
      expect(body1.preferences.dailyGoalCents).toBe(15000);
      expect(body1.preferences.goalBasis).toBe('net');
      expect(body1.preferences.weekStartDay).toBe('sun');

      const invalidWeek = await app.request('/api/preferences', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ weekStartDay: 'wed' }),
      });
      expect(invalidWeek.status).toBe(400);

      const cleared = await app.request('/api/preferences', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ dailyGoalCents: null }),
      });
      expect(cleared.status).toBe(200);
      const body2 = (await cleared.json()) as {
        preferences: { dailyGoalCents: number | null };
      };
      expect(body2.preferences.dailyGoalCents).toBeNull();

      const empty = await app.request('/api/preferences', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({}),
      });
      expect(empty.status).toBe(400);
    } finally {
      closeDatabase(db);
    }
  });
});
