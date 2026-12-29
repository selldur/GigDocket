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
const BOOTSTRAP_TOKEN = 'history-boot-token-123';

function cookieHeader(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(raw);
  return match?.[1] ? `${SESSION_COOKIE_NAME}=${match[1]}` : '';
}

describe('History filtering & query validation', () => {
  it('filters shifts and expenses, validates bounds, and paginates accurately', async () => {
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

      await app.request('/api/shifts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          shiftDate: '2026-12-01',
          platform: 'Uber',
          startOdometer: 100,
          endOdometer: 150,
          grossCents: 9000,
          notes: 'airport run',
        }),
      });
      await app.request('/api/shifts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          shiftDate: '2026-12-02',
          platform: 'Lyft',
          startOdometer: 150,
          endOdometer: 180,
          grossCents: 6000,
          notes: 'downtown',
        }),
      });

      const filteredShifts = await app.request(
        '/api/shifts?platform=Uber&q=airport&limit=10&offset=0',
        { headers: { Cookie: cookie } },
      );
      expect(filteredShifts.status).toBe(200);
      const shiftPage = (await filteredShifts.json()) as {
        totalCount: number;
        availablePlatforms: string[];
      };
      expect(shiftPage.totalCount).toBe(1);
      expect(shiftPage.availablePlatforms).toEqual(['Lyft', 'Uber']);

      const badRange = await app.request(
        '/api/shifts?from=2026-12-10&to=2026-12-01',
        { headers: { Cookie: cookie } },
      );
      expect(badRange.status).toBe(400);

      const badLimit = await app.request('/api/expenses?limit=999', {
        headers: { Cookie: cookie },
      });
      expect(badLimit.status).toBe(400);

      const badCategory = await app.request('/api/expenses?category=bogus', {
        headers: { Cookie: cookie },
      });
      expect(badCategory.status).toBe(400);

      await app.request('/api/expenses', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          expenseDate: '2026-12-02',
          category: 'non_car',
          amountCents: 2500,
          store: 'Phone Co',
        }),
      });

      const expFiltered = await app.request('/api/expenses?category=non_car&q=Phone', {
        headers: { Cookie: cookie },
      });
      expect(expFiltered.status).toBe(200);
      const expPage = (await expFiltered.json()) as {
        totalCount: number;
        filteredTotals: { totalAmountCents: number };
      };
      expect(expPage.totalCount).toBe(1);
      expect(expPage.filteredTotals.totalAmountCents).toBe(2500);
    } finally {
      closeDatabase(db);
    }
  });
});
