import { Hono } from 'hono';
import {
  createVehicle,
  deleteVehicle,
  listVehicles,
  newVehicleSchema,
  updateVehicle,
  updateVehicleSchema,
} from '../../core/db/vehiclesRepo.js';
import { requireAuth } from '../middleware/auth.js';
import type { AppEnv, ServerDependencies } from '../types.js';
import { parseJsonBody } from './helpers.js';

/** Creates authenticated, user-scoped optional vehicle routes under `/api`. */
export function createVehiclesRoutes(deps: ServerDependencies): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/vehicles', requireAuth);
  routes.use('/vehicles/*', requireAuth);

  routes.get('/vehicles', (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const includeArchived = c.req.query('includeArchived') === 'true';
    const vehicles = listVehicles(deps.db, session.user.id, { includeArchived });
    return c.json({ vehicles });
  });

  routes.post('/vehicles', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const body = await parseJsonBody(c, newVehicleSchema, 'Invalid vehicle payload');
    if (!body.ok) return body.response;

    const vehicle = createVehicle(deps.db, session.user.id, body.data);
    return c.json({ vehicle }, 201);
  });

  routes.patch('/vehicles/:id', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const body = await parseJsonBody(
      c,
      updateVehicleSchema,
      'Invalid vehicle update payload',
    );
    if (!body.ok) return body.response;

    const vehicle = updateVehicle(
      deps.db,
      session.user.id,
      c.req.param('id'),
      body.data,
    );
    if (!vehicle) {
      return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
    }
    return c.json({ vehicle });
  });

  routes.delete('/vehicles/:id', (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const deleted = deleteVehicle(deps.db, session.user.id, c.req.param('id'));
    if (!deleted) {
      return c.json({ error: 'NOT_FOUND', message: 'Vehicle not found' }, 404);
    }
    return c.json({ deleted: true });
  });

  return routes;
}
