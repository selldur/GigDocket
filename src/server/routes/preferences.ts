import { Hono } from 'hono';
import {
  getUserPreferences,
  updatePreferencesSchema,
  updateUserPreferences,
} from '../../core/index.js';
import { requireAuth } from '../middleware/auth.js';
import type { AppEnv, ServerDependencies } from '../types.js';
import { parseJsonBody } from './helpers.js';

/** Creates authenticated, user-scoped preferences routes under `/api`. */
export function createPreferencesRoutes(deps: ServerDependencies): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/preferences', requireAuth);

  routes.get('/preferences', (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json(
        { error: 'UNAUTHORIZED', message: 'Authentication required' },
        401,
      );
    }
    const preferences = getUserPreferences(deps.db, session.user.id);
    return c.json({ preferences });
  });

  routes.patch('/preferences', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json(
        { error: 'UNAUTHORIZED', message: 'Authentication required' },
        401,
      );
    }
    const body = await parseJsonBody(
      c,
      updatePreferencesSchema,
      'Invalid preferences payload',
    );
    if (!body.ok) return body.response;

    const preferences = updateUserPreferences(
      deps.db,
      session.user.id,
      body.data,
    );
    return c.json({ preferences });
  });

  return routes;
}
