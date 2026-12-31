import { Hono } from 'hono';
import { requireAuth } from '../middleware/auth.js';
import type { AppEnv, ServerDependencies } from '../types.js';
import { parseJsonBody } from './helpers.js';

// Import core functions directly (matches existing route patterns)
import { parseCsv, detectColumnMapping } from '../../core/import/csv.js';
import { previewImport } from '../../core/import/preview.js';
import { commitImport } from '../../core/import/commit.js';
import { saveImportPreset, listImportPresets, deleteImportPreset } from '../../core/import/presets.js';

/**
 * CSV Import API routes.
 * Handles parsing, mapping, previewing, committing, and managing import presets.
 */
export function createImportRoutes(deps: ServerDependencies): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/import', requireAuth);
  routes.use('/import/*', requireAuth);

  // Parse and validate uploaded CSV
  routes.post('/import/parse', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }

    try {
      const body = await parseJsonBody(c, null, 'Invalid parse payload');
      if (!body.ok) return body.response;

      const { text } = body.data;
      if (!text) {
        return c.json({ error: 'VALIDATION_ERROR', message: 'CSV text is required' }, 400);
      }

      const result = parseCsv(text);
      return c.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: 'INTERNAL_ERROR', message: msg }, 500);
    }
  });

  // Detect and suggest column mappings
  routes.post('/import/detect', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }

    try {
      const body = await parseJsonBody(c, null, 'Invalid detect payload');
      if (!body.ok) return body.response;

      const { headers } = body.data;
      if (!headers || !Array.isArray(headers)) {
        return c.json({ error: 'VALIDATION_ERROR', message: 'Headers array is required' }, 400);
      }

      const result = detectColumnMapping(headers);
      return c.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: 'INTERNAL_ERROR', message: msg }, 500);
    }
  });

  // Preview import with mapping applied
  routes.post('/import/preview', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }

    try {
      const body = await parseJsonBody(c, null, 'Invalid preview payload');
      if (!body.ok) return body.response;

      const { text, mapping, entityType } = body.data;
      if (!text) {
        return c.json({ error: 'VALIDATION_ERROR', message: 'CSV text is required' }, 400);
      }
      if (!mapping) {
        return c.json({ error: 'VALIDATION_ERROR', message: 'Column mapping is required' }, 400);
      }

      const parsed = parseCsv(text);

      // Validate required fields are mapped
      const errors: string[] = [];
      if (!mapping.date) {
        errors.push('Date column is not mapped');
      }
      if (entityType === 'shift' && !mapping.gross) {
        errors.push('Gross pay column is not mapped for shifts');
      }
      if (entityType === 'expense' && !mapping.total) {
        errors.push('Amount column is not mapped for expenses');
      }

      if (errors.length > 0) {
        return c.json({ rows: [], errors }, 400);
      }

      const result = previewImport(parsed.rows, entityType, mapping, deps.db, session.user.id);
      return c.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: 'INTERNAL_ERROR', message: msg }, 500);
    }
  });

  // Commit import to database
  routes.post('/import/commit', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }

    try {
      const body = await parseJsonBody(c, null, 'Invalid commit payload');
      if (!body.ok) return body.response;

      const { text, mapping, entityType } = body.data;
      if (!text) {
        return c.json({ error: 'VALIDATION_ERROR', message: 'CSV text is required' }, 400);
      }
      if (!mapping) {
        return c.json({ error: 'VALIDATION_ERROR', message: 'Column mapping is required' }, 400);
      }

      const parsed = parseCsv(text);
      const result = commitImport(deps.db, session.user.id, entityType, mapping, parsed.rows);
      return c.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: 'INTERNAL_ERROR', message: msg }, 500);
    }
  });

  // List saved presets
  routes.get('/import/presets', (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }

    const entityType = c.req.query('entityType') as 'shift' | 'expense' | undefined;
    const presets = listImportPresets(deps.db, session.user.id, entityType);
    return c.json({ presets });
  });

  // Save a preset
  routes.post('/import/presets', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }

    try {
      const body = await parseJsonBody(c, null, 'Invalid preset payload');
      if (!body.ok) return body.response;

      const { name, entityType, columnMapping, dateFormat, amountField } = body.data;
      if (!name || !entityType || !columnMapping) {
        return c.json({ error: 'VALIDATION_ERROR', message: 'Missing required preset fields' }, 400);
      }

      const preset = saveImportPreset(deps.db, session.user.id, {
        name,
        entityType,
        columnMapping,
        dateFormat,
        amountField,
      });
      return c.json({ preset }, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: 'INTERNAL_ERROR', message: msg }, 500);
    }
  });

  // Delete a preset
  routes.delete('/import/presets/:id', (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }

    const deleted = deleteImportPreset(deps.db, session.user.id, c.req.param('id'));
    if (!deleted) {
      return c.json({ error: 'NOT_FOUND', message: 'Preset not found' }, 404);
    }
    return c.json({ deleted: true });
  });

  return routes;
}