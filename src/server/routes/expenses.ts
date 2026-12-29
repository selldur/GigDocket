import { Hono } from 'hono';
import {
  createExpense,
  deleteExpenseWithReceipt,
  deleteReceiptFile,
  listExpensesPage,
  listFuelAnchorChainBefore,
  newExpenseSchema,
  resolveReceiptRoot,
  updateExpense,
} from '../../core/index.js';
import { requireAuth } from '../middleware/auth.js';
import type { AppEnv, ServerDependencies } from '../types.js';
import { parseJsonBody } from './helpers.js';
import { parseExpenseHistoryQuery } from './queryParsers.js';

/** Creates authenticated, user-scoped expense routes under `/api`. */
export function createExpensesRoutes(deps: ServerDependencies): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/expenses', requireAuth);
  routes.use('/expenses/*', requireAuth);

  routes.get('/expenses', (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const query = parseExpenseHistoryQuery(
      c.req.query('from'),
      c.req.query('to'),
      c.req.query('category'),
      c.req.query('q'),
      c.req.query('limit'),
      c.req.query('offset'),
      c.req.query('vehicleId'),
    );
    if (!query.ok) {
      return c.json({ error: 'VALIDATION_ERROR', message: query.message }, 400);
    }

    const page = listExpensesPage(deps.db, session.user.id, query.value);
    const shouldAttachFuelAnchors =
      !query.value.query &&
      (!query.value.category || query.value.category === 'fuel') &&
      page.expenses.length > 0;

    if (shouldAttachFuelAnchors) {
      const oldestDate = page.expenses[page.expenses.length - 1]?.expenseDate;
      const fuelAnchorExpenses = oldestDate
        ? listFuelAnchorChainBefore(deps.db, session.user.id, oldestDate)
        : [];
      return c.json({ ...page, fuelAnchorExpenses });
    }

    return c.json(page);
  });

  routes.post('/expenses', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const body = await parseJsonBody(c, newExpenseSchema, 'Invalid expense payload');
    if (!body.ok) return body.response;

    try {
      const expense = createExpense(deps.db, session.user.id, body.data);
      return c.json({ expense }, 201);
    } catch (err) {
      if (isVehicleNotFoundError(err)) {
        return c.json({ error: 'VALIDATION_ERROR', message: 'Vehicle not found' }, 400);
      }
      throw err;
    }
  });

  routes.patch('/expenses/:id', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const body = await parseJsonBody(c, newExpenseSchema, 'Invalid expense payload');
    if (!body.ok) return body.response;

    try {
      const expense = updateExpense(
        deps.db,
        session.user.id,
        c.req.param('id'),
        body.data,
      );
      if (!expense) {
        return c.json({ error: 'NOT_FOUND', message: 'Expense not found' }, 404);
      }
      return c.json({ expense });
    } catch (err) {
      if (isVehicleNotFoundError(err)) {
        return c.json({ error: 'VALIDATION_ERROR', message: 'Vehicle not found' }, 400);
      }
      throw err;
    }
  });

  routes.delete('/expenses/:id', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const { deleted, storageKey } = deleteExpenseWithReceipt(
      deps.db,
      session.user.id,
      c.req.param('id'),
    );
    if (!deleted) {
      return c.json({ error: 'NOT_FOUND', message: 'Expense not found' }, 404);
    }
    if (storageKey) {
      const receiptRoot = deps.receiptRoot ?? resolveReceiptRoot(deps.config.dbPath);
      await deleteReceiptFile(receiptRoot, storageKey);
    }
    return c.json({ deleted: true });
  });

  return routes;
}

function isVehicleNotFoundError(err: unknown): boolean {
  return err instanceof Error && err.message === 'Vehicle not found';
}
