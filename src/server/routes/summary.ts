import { Hono } from 'hono';
import {
  computeSummary,
  listExpenses,
  listFuelAnchorChainBefore,
  listShifts,
} from '../../core/index.js';
import { requireAuth } from '../middleware/auth.js';
import type { AppEnv, ServerDependencies } from '../types.js';
import { parseListQuery } from './queryParsers.js';

/** Creates authenticated, user-scoped ledger summary routes under `/api`. */
export function createSummaryRoutes(deps: ServerDependencies): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/summary', requireAuth);

  routes.get('/summary', (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const query = parseListQuery(c.req.query('from'), c.req.query('to'), undefined);
    if (!query.ok) {
      return c.json({ error: 'VALIDATION_ERROR', message: query.message }, 400);
    }

    const shifts = listShifts(deps.db, session.user.id, query.value);
    const expenses = listExpenses(deps.db, session.user.id, query.value);
    const fuelAnchor = query.value.fromDate
      ? listFuelAnchorChainBefore(
          deps.db,
          session.user.id,
          query.value.fromDate,
        )
      : [];
    const summary = computeSummary(shifts, expenses, fuelAnchor);

    return c.json({
      summary,
      from: query.value.fromDate ?? null,
      to: query.value.toDate ?? null,
    });
  });

  return routes;
}
