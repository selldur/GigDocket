import { Hono } from 'hono';
import {
  PlatformConflictError,
  createPlatform,
  deletePlatform,
  listPlatforms,
  newGigPlatformSchema,
  reorderGigPlatformsSchema,
  reorderPlatforms,
  updateGigPlatformSchema,
  updatePlatform,
} from '../../core/db/platformsRepo.js';
import { requireAuth } from '../middleware/auth.js';
import type { AppEnv, ServerDependencies } from '../types.js';
import { parseJsonBody } from './helpers.js';

/** Creates authenticated, user-scoped custom gig platform routes under `/api`. */
export function createPlatformsRoutes(deps: ServerDependencies): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/platforms', requireAuth);
  routes.use('/platforms/*', requireAuth);

  routes.get('/platforms', (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const includeArchived = c.req.query('includeArchived') === 'true';
    const platforms = listPlatforms(deps.db, session.user.id, { includeArchived });
    return c.json({ platforms });
  });

  routes.post('/platforms', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const body = await parseJsonBody(c, newGigPlatformSchema, 'Invalid platform payload');
    if (!body.ok) return body.response;

    try {
      const platform = createPlatform(deps.db, session.user.id, body.data);
      return c.json({ platform }, 201);
    } catch (err) {
      if (err instanceof PlatformConflictError) {
        return c.json({ error: 'CONFLICT', message: err.message }, 409);
      }
      throw err;
    }
  });

  routes.post('/platforms/reorder', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const body = await parseJsonBody(
      c,
      reorderGigPlatformsSchema,
      'Invalid platform reorder payload',
    );
    if (!body.ok) return body.response;

    const platforms = reorderPlatforms(deps.db, session.user.id, body.data);
    return c.json({ platforms });
  });

  routes.patch('/platforms/:id', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const body = await parseJsonBody(
      c,
      updateGigPlatformSchema,
      'Invalid platform update payload',
    );
    if (!body.ok) return body.response;

    try {
      const platform = updatePlatform(
        deps.db,
        session.user.id,
        c.req.param('id'),
        body.data,
      );
      if (!platform) {
        return c.json({ error: 'NOT_FOUND', message: 'Platform not found' }, 404);
      }
      return c.json({ platform });
    } catch (err) {
      if (err instanceof PlatformConflictError) {
        return c.json({ error: 'CONFLICT', message: err.message }, 409);
      }
      throw err;
    }
  });

  routes.delete('/platforms/:id', (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const deleted = deletePlatform(deps.db, session.user.id, c.req.param('id'));
    if (!deleted) {
      return c.json({ error: 'NOT_FOUND', message: 'Platform not found' }, 404);
    }
    return c.json({ deleted: true });
  });

  return routes;
}
