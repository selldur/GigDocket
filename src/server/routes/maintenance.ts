import { Hono } from 'hono';
import {
  completeMaintenanceEvent,
  completeMaintenanceSchema,
  createMaintenanceEvent,
  deleteMaintenanceEvent,
  getCurrentOdometersByVehicle,
  listMaintenanceEvents,
  newMaintenanceEventSchema,
  updateMaintenanceEvent,
  updateMaintenanceEventSchema,
} from '../../core/db/maintenanceRepo.js';
import {
  computeMaintenanceStatus,
  resolveEventOdometer,
} from '../../core/maintenance.js';
import { requireAuth } from '../middleware/auth.js';
import type { AppEnv, ServerDependencies } from '../types.js';
import { parseJsonBody } from './helpers.js';

function todayUtcIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Creates authenticated, user-scoped maintenance event and reminder routes under `/api`. */
export function createMaintenanceRoutes(deps: ServerDependencies): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/maintenance', requireAuth);
  routes.use('/maintenance/*', requireAuth);

  routes.get('/maintenance', (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const includeArchived = c.req.query('includeArchived') === 'true';
    const vehicleId = c.req.query('vehicleId')?.trim() || undefined;
    const events = listMaintenanceEvents(deps.db, session.user.id, {
      includeArchived,
      ...(vehicleId ? { vehicleId } : {}),
    });
    const currentOdometers = getCurrentOdometersByVehicle(deps.db, session.user.id);
    const today = todayUtcIsoDate();
    const statuses = events.map((event) =>
      computeMaintenanceStatus(
        event,
        resolveEventOdometer(event.vehicleId, currentOdometers),
        today,
      ),
    );
    return c.json({ events, statuses, currentOdometers });
  });

  routes.post('/maintenance', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const body = await parseJsonBody(
      c,
      newMaintenanceEventSchema,
      'Invalid maintenance event payload',
    );
    if (!body.ok) return body.response;

    try {
      const event = createMaintenanceEvent(deps.db, session.user.id, body.data);
      const currentOdometers = getCurrentOdometersByVehicle(deps.db, session.user.id);
      const status = computeMaintenanceStatus(
        event,
        resolveEventOdometer(event.vehicleId, currentOdometers),
        todayUtcIsoDate(),
      );
      return c.json({ event, status }, 201);
    } catch (err) {
      if (err instanceof Error && err.message === 'Vehicle not found') {
        return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
      }
      throw err;
    }
  });

  routes.patch('/maintenance/:id', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const body = await parseJsonBody(
      c,
      updateMaintenanceEventSchema,
      'Invalid maintenance update payload',
    );
    if (!body.ok) return body.response;

    try {
      const event = updateMaintenanceEvent(
        deps.db,
        session.user.id,
        c.req.param('id'),
        body.data,
      );
      if (!event) {
        return c.json(
          { error: 'NOT_FOUND', message: 'Maintenance event not found' },
          404,
        );
      }
      const currentOdometers = getCurrentOdometersByVehicle(deps.db, session.user.id);
      const status = computeMaintenanceStatus(
        event,
        resolveEventOdometer(event.vehicleId, currentOdometers),
        todayUtcIsoDate(),
      );
      return c.json({ event, status });
    } catch (err) {
      if (err instanceof Error && err.message === 'Vehicle not found') {
        return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
      }
      throw err;
    }
  });

  routes.post('/maintenance/:id/complete', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const body = await parseJsonBody(
      c,
      completeMaintenanceSchema,
      'Invalid maintenance completion payload',
    );
    if (!body.ok) return body.response;

    const today = todayUtcIsoDate();
    const event = completeMaintenanceEvent(
      deps.db,
      session.user.id,
      c.req.param('id'),
      body.data,
      today,
    );
    if (!event) {
      return c.json(
        { error: 'NOT_FOUND', message: 'Maintenance event not found' },
        404,
      );
    }
    const currentOdometers = getCurrentOdometersByVehicle(deps.db, session.user.id);
    const status = computeMaintenanceStatus(
      event,
      resolveEventOdometer(event.vehicleId, currentOdometers),
      today,
    );
    return c.json({ event, status });
  });

  routes.delete('/maintenance/:id', (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const deleted = deleteMaintenanceEvent(deps.db, session.user.id, c.req.param('id'));
    if (!deleted) {
      return c.json(
        { error: 'NOT_FOUND', message: 'Maintenance event not found' },
        404,
      );
    }
    return c.json({ deleted: true });
  });

  return routes;
}
