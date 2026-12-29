import { Hono } from 'hono';
import {
  computeMonthlyTrends,
  listExpenses,
  listShifts,
} from '../../core/index.js';
import { requireAuth } from '../middleware/auth.js';
import type { AppEnv, ServerDependencies } from '../types.js';

const DEFAULT_TREND_MONTHS = 12;
const MIN_TREND_MONTHS = 3;
const MAX_TREND_MONTHS = 24;

/** Creates authenticated insight routes (monthly MPG and earnings trends) under `/api`. */
export function createInsightsRoutes(deps: ServerDependencies): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/insights/*', requireAuth);

  routes.get('/insights/trends', (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json(
        { error: 'UNAUTHORIZED', message: 'Authentication required' },
        401,
      );
    }

    const monthsParam = parseMonthsQuery(c.req.query('months'));
    if (!monthsParam.ok) {
      return c.json(
        { error: 'VALIDATION_ERROR', message: monthsParam.message },
        400,
      );
    }

    // Load full user history so cross-month partial/full-tank fuel chains bridge cleanly.
    const shifts = listShifts(deps.db, session.user.id);
    const expenses = listExpenses(deps.db, session.user.id);
    const trends = computeMonthlyTrends(shifts, expenses, [], monthsParam.value);

    return c.json(trends);
  });

  return routes;
}

function parseMonthsQuery(
  raw: string | undefined,
): { ok: true; value: number } | { ok: false; message: string } {
  if (raw === undefined || raw.length === 0) {
    return { ok: true, value: DEFAULT_TREND_MONTHS };
  }
  if (!/^\d+$/.test(raw)) {
    return {
      ok: false,
      message: 'Invalid "months" (expected integer 3..24)',
    };
  }
  const num = Number(raw);
  if (
    !Number.isInteger(num) ||
    num < MIN_TREND_MONTHS ||
    num > MAX_TREND_MONTHS
  ) {
    return {
      ok: false,
      message: 'Invalid "months" (expected integer 3..24)',
    };
  }
  return { ok: true, value: num };
}
