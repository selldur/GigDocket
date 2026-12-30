import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import {
  closeDatabase,
  createAuthService,
  createLogger,
  openDatabase,
  parseEnvConfig,
} from '../../src/core/index.js';
import type {
  CurrentOdometersSummary,
  MaintenanceEvent,
  MaintenanceStatus,
} from '../../src/core/maintenanceTypes.js';
import type { Vehicle } from '../../src/core/vehicleTypes.js';
import { sessionMiddleware } from '../../src/server/middleware/auth.js';
import { csrfOriginMiddleware } from '../../src/server/middleware/csrf.js';
import { createAuthRoutes } from '../../src/server/routes/auth.js';
import { createMaintenanceRoutes } from '../../src/server/routes/maintenance.js';
import { createShiftsRoutes } from '../../src/server/routes/shifts.js';
import { createVehiclesRoutes } from '../../src/server/routes/vehicles.js';
import { SESSION_COOKIE_NAME, type AppEnv } from '../../src/server/types.js';

const APP_ORIGIN = 'http://localhost:3000';
const BOOTSTRAP_TOKEN = 'maint-boot-token-123';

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
  app.route('/api', createVehiclesRoutes(deps));
  app.route('/api', createShiftsRoutes(deps));
  app.route('/api', createMaintenanceRoutes(deps));

  return { app, db, auth };
}

describe('Maintenance API', () => {
  it('supports auth-scoped CRUD, derived odometers, 1-tap complete, and vehicle IDOR rejection', async () => {
    const { app, db, auth } = createTestServer();
    try {
      expect((await app.request('/api/maintenance')).status).toBe(401);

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

      const vehRes = await app.request('/api/vehicles', {
        method: 'POST',
        headers: headers1,
        body: JSON.stringify({ name: '2019 Civic', isDefault: true }),
      });
      const { vehicle } = (await vehRes.json()) as { vehicle: Vehicle };

      await app.request('/api/shifts', {
        method: 'POST',
        headers: headers1,
        body: JSON.stringify({
          shiftDate: '2026-12-20',
          platform: 'Uber',
          startOdometer: 40000,
          endOdometer: 45200,
          grossCents: 9000,
          vehicleId: vehicle.id,
        }),
      });

      // Create overdue oil change
      const createRes = await app.request('/api/maintenance', {
        method: 'POST',
        headers: headers1,
        body: JSON.stringify({
          name: 'Oil Change',
          vehicleId: vehicle.id,
          odometerInterval: 5000,
          monthInterval: 6,
          lastServiceOdometer: 40000,
          lastServiceDate: '2026-06-01',
        }),
      });
      expect(createRes.status).toBe(201);
      const { event, status } = (await createRes.json()) as {
        event: MaintenanceEvent;
        status: MaintenanceStatus;
      };
      expect(status.urgency).toBe('overdue');
      expect(status.milesRemaining).toBe(-200);

      // List returns events, statuses, and currentOdometers
      const listRes = await app.request('/api/maintenance', {
        headers: { Cookie: cookie1 },
      });
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as {
        events: MaintenanceEvent[];
        statuses: MaintenanceStatus[];
        currentOdometers: CurrentOdometersSummary;
      };
      expect(listJson.events).toHaveLength(1);
      expect(listJson.currentOdometers.byVehicleId[vehicle.id]).toBe(45200);

      // 1-tap Mark Done
      const doneRes = await app.request(`/api/maintenance/${event.id}/complete`, {
        method: 'POST',
        headers: headers1,
        body: JSON.stringify({}),
      });
      expect(doneRes.status).toBe(200);
      const doneJson = (await doneRes.json()) as {
        event: MaintenanceEvent;
        status: MaintenanceStatus;
      };
      expect(doneJson.event.lastServiceOdometer).toBe(45200);
      expect(doneJson.status.urgency).toBe('ok');

      // Second user IDOR blocked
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
      const headers2 = {
        Origin: APP_ORIGIN,
        Cookie: cookieHeader(login2),
        'Content-Type': 'application/json',
      };
      const idorVeh = await app.request('/api/maintenance', {
        method: 'POST',
        headers: headers2,
        body: JSON.stringify({ name: 'Tires', vehicleId: vehicle.id }),
      });
      expect(idorVeh.status).toBe(404);
      const idorDel = await app.request(`/api/maintenance/${event.id}`, {
        method: 'DELETE',
        headers: headers2,
      });
      expect(idorDel.status).toBe(404);

      // Owner delete works
      const delRes = await app.request(`/api/maintenance/${event.id}`, {
        method: 'DELETE',
        headers: headers1,
      });
      expect(delRes.status).toBe(200);
    } finally {
      closeDatabase(db);
    }
  });
});
