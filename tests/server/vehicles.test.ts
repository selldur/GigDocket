import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import {
  closeDatabase,
  createAuthService,
  createLogger,
  openDatabase,
  parseEnvConfig,
} from '../../src/core/index.js';
import type { Vehicle } from '../../src/core/vehicleTypes.js';
import { sessionMiddleware } from '../../src/server/middleware/auth.js';
import { csrfOriginMiddleware } from '../../src/server/middleware/csrf.js';
import { createAuthRoutes } from '../../src/server/routes/auth.js';
import { createExpensesRoutes } from '../../src/server/routes/expenses.js';
import { createShiftsRoutes } from '../../src/server/routes/shifts.js';
import { createVehiclesRoutes } from '../../src/server/routes/vehicles.js';
import { SESSION_COOKIE_NAME, type AppEnv } from '../../src/server/types.js';

const APP_ORIGIN = 'http://localhost:3000';
const BOOTSTRAP_TOKEN = 'veh-boot-token-123';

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
  app.use('*', csrfOriginMiddleware(config.appOrigin, logger));
  app.use('/api/*', sessionMiddleware(auth));
  app.route('/api/auth', createAuthRoutes(deps));
  app.route('/api', createVehiclesRoutes(deps));
  app.route('/api', createShiftsRoutes(deps));
  app.route('/api', createExpensesRoutes(deps));

  return { app, db, auth };
}

describe('Vehicles API', () => {
  it('supports auth-scoped CRUD and rejects foreign vehicleId with 400 on shift/expense create', async () => {
    const { app, db, auth } = createTestServer();
    try {
      const unauth = await app.request('/api/vehicles');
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
      expect(boot.status).toBe(201);
      const cookie1 = cookieHeader(boot);
      const headers1 = {
        Origin: APP_ORIGIN,
        Cookie: cookie1,
        'Content-Type': 'application/json',
      };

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
      expect(login2.status).toBe(200);
      const cookie2 = cookieHeader(login2);
      const headers2 = {
        Origin: APP_ORIGIN,
        Cookie: cookie2,
        'Content-Type': 'application/json',
      };

      const create1 = await app.request('/api/vehicles', {
        method: 'POST',
        headers: headers1,
        body: JSON.stringify({ name: 'Civic' }),
      });
      expect(create1.status).toBe(201);
      const car1 = ((await create1.json()) as { vehicle: Vehicle }).vehicle;
      expect(car1.isDefault).toBe(true);

      const create2 = await app.request('/api/vehicles', {
        method: 'POST',
        headers: headers2,
        body: JSON.stringify({ name: 'Prius' }),
      });
      expect(create2.status).toBe(201);
      const car2 = ((await create2.json()) as { vehicle: Vehicle }).vehicle;

      // Driver 1 cannot create shift/expense using Driver 2's vehicleId (IDOR -> 400).
      const badShift = await app.request('/api/shifts', {
        method: 'POST',
        headers: headers1,
        body: JSON.stringify({
          shiftDate: '2026-12-20',
          platform: 'Uber',
          startOdometer: 100,
          endOdometer: 150,
          grossCents: 5000,
          vehicleId: car2.id,
        }),
      });
      expect(badShift.status).toBe(400);

      const badExpense = await app.request('/api/expenses', {
        method: 'POST',
        headers: headers1,
        body: JSON.stringify({
          expenseDate: '2026-12-20',
          category: 'fuel',
          amountCents: 3000,
          odometer: 150,
          fuelGallons: 9,
          vehicleId: car2.id,
        }),
      });
      expect(badExpense.status).toBe(400);

      // Valid shift/expense with Driver 1's own vehicleId succeed and support ?vehicleId filtering.
      const goodShift = await app.request('/api/shifts', {
        method: 'POST',
        headers: headers1,
        body: JSON.stringify({
          shiftDate: '2026-12-20',
          platform: 'Uber',
          startOdometer: 100,
          endOdometer: 150,
          grossCents: 5000,
          vehicleId: car1.id,
        }),
      });
      expect(goodShift.status).toBe(201);

      const filteredShifts = await app.request(
        `/api/shifts?vehicleId=${encodeURIComponent(car1.id)}`,
        { headers: { Cookie: cookie1 } },
      );
      expect(filteredShifts.status).toBe(200);
      expect(((await filteredShifts.json()) as { totalCount: number }).totalCount).toBe(1);

      // Cross-user PATCH/DELETE return 404.
      const patchOther = await app.request(`/api/vehicles/${car2.id}`, {
        method: 'PATCH',
        headers: headers1,
        body: JSON.stringify({ name: 'Hijacked' }),
      });
      expect(patchOther.status).toBe(404);

      const archive = await app.request(`/api/vehicles/${car1.id}`, {
        method: 'PATCH',
        headers: headers1,
        body: JSON.stringify({ archived: true }),
      });
      expect(archive.status).toBe(200);
      expect(((await archive.json()) as { vehicle: Vehicle }).vehicle.isDefault).toBe(
        false,
      );

      const listActive = await app.request('/api/vehicles', {
        headers: { Cookie: cookie1 },
      });
      expect(((await listActive.json()) as { vehicles: Vehicle[] }).vehicles).toHaveLength(
        0,
      );

      const listAll = await app.request('/api/vehicles?includeArchived=true', {
        headers: { Cookie: cookie1 },
      });
      expect(((await listAll.json()) as { vehicles: Vehicle[] }).vehicles).toHaveLength(1);

      const del = await app.request(`/api/vehicles/${car1.id}`, {
        method: 'DELETE',
        headers: headers1,
      });
      expect(del.status).toBe(200);
    } finally {
      closeDatabase(db);
    }
  });
});
