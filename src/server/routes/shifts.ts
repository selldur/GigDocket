import { Hono } from 'hono';
import {
  cancelActiveShift,
  createShift,
  deleteShift,
  endActiveShift,
  endShiftSchema,
  getActiveShift,
  listShiftsPage,
  newShiftSchema,
  startActiveShift,
  startShiftSchema,
  updateActiveShift,
  updateActiveShiftSchema,
  updateShift,
} from '../../core/index.js';
import { requireAuth } from '../middleware/auth.js';
import type { AppEnv, ServerDependencies } from '../types.js';
import { parseJsonBody } from './helpers.js';
import { parseShiftHistoryQuery } from './queryParsers.js';

/** Creates authenticated, user-scoped shift and live-shift routes under `/api`. */
export function createShiftsRoutes(deps: ServerDependencies): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/shifts', requireAuth);
  routes.use('/shifts/*', requireAuth);

  routes.get('/shifts', (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const query = parseShiftHistoryQuery(
      c.req.query('from'),
      c.req.query('to'),
      c.req.query('platform'),
      c.req.query('q'),
      c.req.query('limit'),
      c.req.query('offset'),
      c.req.query('vehicleId'),
    );
    if (!query.ok) {
      return c.json({ error: 'VALIDATION_ERROR', message: query.message }, 400);
    }

    const page = listShiftsPage(deps.db, session.user.id, query.value);
    return c.json(page);
  });

  routes.post('/shifts', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const body = await parseJsonBody(c, newShiftSchema, 'Invalid shift payload');
    if (!body.ok) return body.response;

    try {
      const shift = createShift(deps.db, session.user.id, body.data);
      return c.json({ shift }, 201);
    } catch (err) {
      if (isVehicleNotFoundError(err)) {
        return c.json({ error: 'VALIDATION_ERROR', message: 'Vehicle not found' }, 400);
      }
      throw err;
    }
  });

  // Static `/shifts/active` routes must stay registered before `/shifts/:id`.
  routes.get('/shifts/active', (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const activeShift = getActiveShift(deps.db, session.user.id);
    return c.json({ activeShift });
  });

  routes.post('/shifts/active', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const body = await parseJsonBody(c, startShiftSchema, 'Invalid start shift payload');
    if (!body.ok) return body.response;

    try {
      const activeShift = startActiveShift(deps.db, session.user.id, {
        ...body.data,
        startedAt: body.data.startedAt ?? nowIso(deps),
      });
      return c.json({ activeShift }, 201);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'An active shift is already in progress';
      if (message.includes('already in progress')) {
        return c.json({ error: 'CONFLICT', message }, 409);
      }
      if (isVehicleNotFoundError(err)) {
        return c.json({ error: 'VALIDATION_ERROR', message: 'Vehicle not found' }, 400);
      }
      throw err;
    }
  });

  routes.patch('/shifts/active', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const body = await parseJsonBody(
      c,
      updateActiveShiftSchema,
      'Invalid active shift update payload',
    );
    if (!body.ok) return body.response;

    try {
      const activeShift = updateActiveShift(
        deps.db,
        session.user.id,
        body.data,
      );
      if (!activeShift) {
        return c.json({ error: 'NOT_FOUND', message: 'No active shift in progress' }, 404);
      }
      return c.json({ activeShift });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to update active shift';
      if (message.includes('Stops count must be between')) {
        return c.json({ error: 'VALIDATION_ERROR', message }, 400);
      }
      throw err;
    }
  });

  routes.post('/shifts/active/end', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const body = await parseJsonBody(c, endShiftSchema, 'Invalid end shift payload');
    if (!body.ok) return body.response;

    try {
      const shift = endActiveShift(deps.db, session.user.id, {
        ...body.data,
        endedAt: body.data.endedAt ?? nowIso(deps),
      });
      return c.json({ shift }, 201);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to end active shift';
      if (message.includes('No active shift')) {
        return c.json({ error: 'NOT_FOUND', message }, 404);
      }
      if (message.includes('odometer') || message.includes('timestamp')) {
        return c.json({ error: 'VALIDATION_ERROR', message }, 400);
      }
      if (isVehicleNotFoundError(err)) {
        return c.json({ error: 'VALIDATION_ERROR', message: 'Vehicle not found' }, 400);
      }
      throw err;
    }
  });

  routes.delete('/shifts/active', (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const cancelled = cancelActiveShift(deps.db, session.user.id);
    if (!cancelled) {
      return c.json({ error: 'NOT_FOUND', message: 'No active shift in progress' }, 404);
    }
    return c.json({ cancelled: true });
  });

  routes.patch('/shifts/:id', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const body = await parseJsonBody(c, newShiftSchema, 'Invalid shift payload');
    if (!body.ok) return body.response;

    try {
      const shift = updateShift(deps.db, session.user.id, c.req.param('id'), body.data);
      if (!shift) {
        return c.json({ error: 'NOT_FOUND', message: 'Shift not found' }, 404);
      }
      return c.json({ shift });
    } catch (err) {
      if (isVehicleNotFoundError(err)) {
        return c.json({ error: 'VALIDATION_ERROR', message: 'Vehicle not found' }, 400);
      }
      throw err;
    }
  });

  routes.delete('/shifts/:id', (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const deleted = deleteShift(deps.db, session.user.id, c.req.param('id'));
    if (!deleted) {
      return c.json({ error: 'NOT_FOUND', message: 'Shift not found' }, 404);
    }
    return c.json({ deleted: true });
  });

  return routes;
}

function nowIso(deps: ServerDependencies): string {
  return (deps.now ? deps.now() : new Date()).toISOString();
}

function isVehicleNotFoundError(err: unknown): boolean {
  return err instanceof Error && err.message === 'Vehicle not found';
}
