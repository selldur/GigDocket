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

      // Anchor expenses returned for fuel / unfiltered expense history pages.
      await app.request('/api/expenses', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          expenseDate: '2026-11-20',
          category: 'fuel',
          amountCents: 3500,
          odometer: 10000,
          fuelGallons: 10,
          isFullTank: true,
        }),
      });
      await app.request('/api/expenses', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          expenseDate: '2026-12-05',
          category: 'fuel',
          amountCents: 2800,
          odometer: 10240,
          fuelGallons: 8,
          isFullTank: true,
        }),
      });

      const fuelPageRes = await app.request('/api/expenses?category=fuel&limit=1', {
        headers: { Cookie: cookie },
      });
      expect(fuelPageRes.status).toBe(200);
      const fuelPage = (await fuelPageRes.json()) as {
        expenses: Array<{ expenseDate: string }>;
        fuelAnchorExpenses?: Array<{ expenseDate: string; odometer: number }>;
      };
      expect(fuelPage.expenses).toHaveLength(1);
      expect(fuelPage.expenses[0]?.expenseDate).toBe('2026-12-05');
      expect(fuelPage.fuelAnchorExpenses).toHaveLength(1);
      expect(fuelPage.fuelAnchorExpenses?.[0]?.odometer).toBe(10000);

      // Shifts with stopsCount + multi-app splits round-trip on POST and filter by split platform.
      const splitRes = await app.request('/api/shifts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          shiftDate: '2026-12-06',
          platform: 'DoorDash',
          startOdometer: 200,
          endOdometer: 250,
          grossCents: 0,
          tipsCents: 0,
          stopsCount: 14,
          splits: [
            { platform: 'DoorDash', grossCents: 4000, tipsCents: 1500 },
            { platform: 'Spark', grossCents: 3000, tipsCents: 500 },
          ],
        }),
      });
      expect(splitRes.status).toBe(201);
      const created = (await splitRes.json()) as {
        shift: {
          platform: string;
          grossCents: number;
          tipsCents: number;
          stopsCount: number | null;
          splits?: Array<{ platform: string }>;
        };
      };
      expect(created.shift.platform).toBe('DoorDash + Spark');
      expect(created.shift.grossCents).toBe(7000);
      expect(created.shift.tipsCents).toBe(2000);
      expect(created.shift.stopsCount).toBe(14);
      expect(created.shift.splits).toHaveLength(2);

      const sparkFiltered = await app.request('/api/shifts?platform=Spark', {
        headers: { Cookie: cookie },
      });
      expect(sparkFiltered.status).toBe(200);
      const sparkPage = (await sparkFiltered.json()) as {
        totalCount: number;
        availablePlatforms: string[];
      };
      expect(sparkPage.totalCount).toBe(1);
      expect(sparkPage.availablePlatforms).toContain('Spark');
    } finally {
      closeDatabase(db);
    }
  });
});
