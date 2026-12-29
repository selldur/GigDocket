import { Hono } from 'hono';
import {
  createExpense,
  deleteExpenseWithReceipt,
  deleteReceiptFile,
  listExpensesPage,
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
    );
    if (!query.ok) {
      return c.json({ error: 'VALIDATION_ERROR', message: query.message }, 400);
    }

    const page = listExpensesPage(deps.db, session.user.id, query.value);
    return c.json(page);
  });

  routes.post('/expenses', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const body = await parseJsonBody(c, newExpenseSchema, 'Invalid expense payload');
    if (!body.ok) return body.response;

    const expense = createExpense(deps.db, session.user.id, body.data);
    return c.json({ expense }, 201);
  });

  routes.patch('/expenses/:id', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const body = await parseJsonBody(c, newExpenseSchema, 'Invalid expense payload');
    if (!body.ok) return body.response;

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
