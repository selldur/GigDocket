import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import type { AppEnv, ServerDependencies } from '../types.js';
import { parseJsonBody } from './helpers.js';
import { detectColumnMapping, parseCsv, validateCsvStructure } from '../../core/import/csv.js';
import { commitImport, previewImport } from '../../core/import/importEngine.js';
import { deleteImportPreset, listImportPresets, saveImportPreset } from '../../core/import/presets.js';
import { listImportBatches, undoImportBatch } from '../../core/import/batches.js';
import { deleteReceiptFile, resolveReceiptRoot } from '../../core/receipts/storage.js';

const mappingSchema = z.record(z.string(), z.string());
const defaultsSchema = z
  .object({
    platform: z.string().trim().max(64).optional(),
    category: z.string().trim().max(64).optional(),
    vehicleId: z.string().trim().max(64).nullable().optional(),
  })
  .optional();
const rowOverridesSchema = z
  .record(z.string().regex(/^\d+$/), z.record(z.string().max(32), z.string().max(500)))
  .optional();
const excludedRowIndexesSchema = z
  .array(z.number().int().min(0).max(100_000))
  .max(100_000)
  .optional();
const parseSchema = z.object({ text: z.string() });
const detectSchema = z.object({
  headers: z.array(z.string()),
  entityType: z.enum(['shift', 'expense']),
});
const previewCommitSchema = z.object({
  text: z.string(),
  mapping: mappingSchema,
  entityType: z.enum(['shift', 'expense']),
  fileName: z.string().max(200).optional(),
  defaults: defaultsSchema,
  rowOverrides: rowOverridesSchema,
  excludedRowIndexes: excludedRowIndexesSchema,
});
const presetSchema = z.object({
  name: z.string().trim().min(1).max(100),
  entityType: z.enum(['shift', 'expense']),
  columnMapping: mappingSchema,
});

/** Returns the authenticated session, or a ready-to-return 401 response. */
function requireSession(c: Context<AppEnv>): { session: NonNullable<ReturnType<Context<AppEnv>['get']>> } | { response: Response } {
  const session = c.get('session');
  return session ? { session } : { response: c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401) };
}

/** CSV Import API routes: parse, detect, preview, commit, and preset management. */
export function createImportRoutes(deps: ServerDependencies): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/import', requireAuth);
  routes.use('/import/*', requireAuth);

  routes.post('/import/parse', async (c) => {
    const auth = requireSession(c);
    if ('response' in auth) return auth.response;
    const body = await parseJsonBody(c, parseSchema, 'Invalid parse payload');
    if (!body.ok) return body.response;
    const structure = validateCsvStructure(body.data.text);
    if (!structure.ok) {
      return c.json({ error: 'VALIDATION_ERROR', message: structure.error ?? 'Invalid CSV' }, 400);
    }
    const parsed = parseCsv(body.data.text);
    return c.json({
      headers: parsed.headers,
      rowCount: parsed.rows.length,
      previewRows: parsed.rows.slice(0, 5).map((r) => r.values),
    });
  });

  routes.post('/import/detect', async (c) => {
    const auth = requireSession(c);
    if ('response' in auth) return auth.response;
    const body = await parseJsonBody(c, detectSchema, 'Invalid detect payload');
    if (!body.ok) return body.response;
    return c.json({ mapping: detectColumnMapping(body.data.headers, body.data.entityType) });
  });

  routes.post('/import/preview', async (c) => {
    const auth = requireSession(c);
    if ('response' in auth) return auth.response;
    const body = await parseJsonBody(c, previewCommitSchema, 'Invalid preview payload');
    if (!body.ok) return body.response;
    const { text, mapping, entityType, defaults, rowOverrides, excludedRowIndexes } = body.data;
    const parsed = parseCsv(text);
    if (parsed.headers.length === 0 || parsed.rows.length === 0) {
      return c.json({ error: 'VALIDATION_ERROR', message: 'CSV must have a header row and at least one data row' }, 400);
    }
    return c.json(
      previewImport(deps.db, auth.session.user.id, parsed, mapping, entityType, {
        defaults,
        rowOverrides,
        excludedRowIndexes,
      }),
    );
  });

  routes.post('/import/commit', async (c) => {
    const auth = requireSession(c);
    if ('response' in auth) return auth.response;
    const body = await parseJsonBody(c, previewCommitSchema, 'Invalid commit payload');
    if (!body.ok) return body.response;
    const { text, mapping, entityType, fileName, defaults, rowOverrides, excludedRowIndexes } = body.data;
    const parsed = parseCsv(text);
    if (parsed.headers.length === 0 || parsed.rows.length === 0) {
      return c.json({ error: 'VALIDATION_ERROR', message: 'CSV must have a header row and at least one data row' }, 400);
    }
    const result = commitImport(deps.db, auth.session.user.id, parsed, mapping, entityType, fileName, {
      defaults,
      rowOverrides,
      excludedRowIndexes,
    });
    if (result.errors.length > 0) {
      return c.json({ error: 'IMPORT_FAILED', message: 'Import rolled back', ...result }, 400);
    }
    return c.json(result);
  });

  routes.get('/import/batches', (c) => {
    const auth = requireSession(c);
    if ('response' in auth) return auth.response;
    const raw = c.req.query('type');
    const entityType = raw === 'shift' || raw === 'expense' ? raw : undefined;
    return c.json({ batches: listImportBatches(deps.db, auth.session.user.id, entityType) });
  });

  routes.post('/import/batches/:id/undo', async (c) => {
    const auth = requireSession(c);
    if ('response' in auth) return auth.response;
    const outcome = undoImportBatch(deps.db, auth.session.user.id, c.req.param('id'));
    if (!outcome) {
      return c.json({ error: 'NOT_FOUND', message: 'Import batch not found' }, 404);
    }
    const receiptRoot = deps.receiptRoot ?? resolveReceiptRoot(deps.config.dbPath);
    for (const storageKey of outcome.receiptStorageKeys) {
      try {
        await deleteReceiptFile(receiptRoot, storageKey);
      } catch {
        // Best-effort receipt cleanup: DB rows are already deleted.
      }
    }
    return c.json({
      batchId: outcome.batchId,
      entityType: outcome.entityType,
      deletedCount: outcome.deletedCount,
      alreadyMissingCount: outcome.alreadyMissingCount,
    });
  });

  routes.get('/import/presets', (c) => {
    const auth = requireSession(c);
    if ('response' in auth) return auth.response;
    const raw = c.req.query('type');
    const entityType = raw === 'shift' || raw === 'expense' ? raw : undefined;
    return c.json({ presets: listImportPresets(deps.db, auth.session.user.id, entityType) });
  });

  routes.post('/import/presets', async (c) => {
    const auth = requireSession(c);
    if ('response' in auth) return auth.response;
    const body = await parseJsonBody(c, presetSchema, 'Invalid preset payload');
    if (!body.ok) return body.response;
    try {
      const preset = saveImportPreset(deps.db, auth.session.user.id, body.data);
      return c.json({ preset }, 201);
    } catch (err) {
      return c.json({ error: 'VALIDATION_ERROR', message: err instanceof Error ? err.message : 'Invalid preset' }, 400);
    }
  });

  routes.delete('/import/presets/:id', (c) => {
    const auth = requireSession(c);
    if ('response' in auth) return auth.response;
    const deleted = deleteImportPreset(deps.db, auth.session.user.id, c.req.param('id'));
    if (!deleted) return c.json({ error: 'NOT_FOUND', message: 'Preset not found' }, 404);
    return c.json({ deleted: true });
  });

  return routes;
}
