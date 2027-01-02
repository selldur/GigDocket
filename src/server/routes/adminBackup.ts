import type { DatabaseSync } from 'node:sqlite';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  MAX_RESTORE_BYTES,
  RestoreError,
  RestoreTokenStore,
  createAuthService,
  createDatabaseSnapshot,
  inspectBackupFile,
  swapDatabaseFromVerifiedBackup,
} from '../../core/index.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import type { AppEnv, ServerDependencies } from '../types.js';
import { parseJsonBody } from './helpers.js';

const confirmSchema = z.object({
  restoreToken: z.string().min(1),
  confirm: z.literal(true),
});

/** Maps a RestoreError status to a literal Hono status code. */
function restoreErrorStatus(err: RestoreError): 400 | 413 | 500 {
  return err.status === 400 || err.status === 413 ? err.status : 500;
}

/** Returns a standardized error response for a RestoreError. */
function restoreErrorResponse(c: Context<AppEnv>, err: RestoreError): Response {
  return c.json({ error: 'RESTORE_REJECTED', message: err.message }, restoreErrorStatus(err));
}

/** Rebinds deps.db, deps.auth, and notifies the entrypoint so timers/shutdown stay live. */
function rebindDatabase(deps: ServerDependencies, newDb: DatabaseSync): void {
  const newAuth = createAuthService(newDb, {
    bootstrapToken: deps.config.inviteBootstrapToken,
    logger: deps.logger,
  });
  deps.db = newDb;
  deps.auth = newAuth;
  deps.onDatabaseRestored?.(newDb, newAuth);
}

/** Creates the admin-only backup download and verified restore routes under `/api/admin/backup`. */
export function createAdminBackupRoutes(deps: ServerDependencies): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  // Token store is created once per route factory (one per process in production).
  const restoreTokens = new RestoreTokenStore();

  routes.get('/admin/backup', requireAuth, requireAdmin, (c) => {
    const now = deps.now ? deps.now() : new Date();
    const dateStamp = now.toISOString().slice(0, 10);
    const filename = `hivedocket-backup-${dateStamp}.db`;

    const snapshot = createDatabaseSnapshot(deps.db, deps.config.dbPath);
    try {
      deps.logger.info(
        'admin',
        `Exported SQLite backup snapshot (bytes=${snapshot.sizeBytes}, sha256=${snapshot.sha256.slice(0, 12)})`,
      );

      return c.body(snapshot.bytes, 200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Backup-Bytes': String(snapshot.sizeBytes),
        'X-Backup-Sha256': snapshot.sha256,
      });
    } finally {
      snapshot.cleanup();
    }
  });

  routes.post('/admin/backup/restore/inspect', requireAuth, requireAdmin, async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }

    const formData = await safeFormData(c);
    if (!formData) {
      return c.json({ error: 'VALIDATION_ERROR', message: 'Invalid multipart form data' }, 400);
    }
    const fileEntry = formData.get('backup');
    if (
      typeof fileEntry !== 'object' ||
      fileEntry === null ||
      !('arrayBuffer' in fileEntry) ||
      typeof fileEntry.arrayBuffer !== 'function'
    ) {
      return c.json({ error: 'VALIDATION_ERROR', message: 'Missing "backup" file field' }, 400);
    }

    const bytes = new Uint8Array(await fileEntry.arrayBuffer());
    if (bytes.byteLength > MAX_RESTORE_BYTES) {
      return c.json(
        { error: 'PAYLOAD_TOO_LARGE', message: 'Backup file is too large (50 MB maximum)' },
        413,
      );
    }

    try {
      const { tempFilePath, summary } = inspectBackupFile(deps.config.dbPath, bytes);
      const pending = restoreTokens.create(session.user.id, tempFilePath, summary);
      deps.logger.info(
        'admin',
        `Verified restore candidate for admin (schema=${summary.schemaVersion}, sha256=${summary.sha256.slice(0, 12)})`,
      );
      return c.json(
        {
          restoreToken: pending.token,
          expiresAt: new Date(pending.expiresAtMs).toISOString(),
          summary,
        },
        200,
        { 'Cache-Control': 'no-store' },
      );
    } catch (err) {
      if (err instanceof RestoreError) {
        return restoreErrorResponse(c, err);
      }
      throw err;
    }
  });

  routes.post('/admin/backup/restore/confirm', requireAuth, requireAdmin, async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    const body = await parseJsonBody(c, confirmSchema, 'Invalid confirm payload');
    if (!body.ok) return body.response;

    const pending = restoreTokens.get(body.data.restoreToken);
    if (!pending) {
      return c.json(
        { error: 'VALIDATION_ERROR', message: 'Restore verification expired. Upload the backup again.' },
        400,
      );
    }
    if (pending.adminUserId !== session.user.id) {
      return c.json({ error: 'FORBIDDEN', message: 'This restore was verified by a different admin.' }, 403);
    }
    restoreTokens.consume(body.data.restoreToken);

    let swap: ReturnType<typeof swapDatabaseFromVerifiedBackup>;
    try {
      swap = swapDatabaseFromVerifiedBackup(deps.db, deps.config.dbPath, pending.tempFilePath, deps.logger);
    } catch (err) {
      if (err instanceof RestoreError) {
        if (err.recoveredDb) {
          rebindDatabase(deps, err.recoveredDb);
        } else if (err.rollbackFailed) {
          deps.onFatalRestoreFailure?.();
        }
        return c.json({ error: 'RESTORE_FAILED', message: err.message }, restoreErrorStatus(err));
      }
      throw err;
    }

    rebindDatabase(deps, swap.db);

    deps.logger.info(
      'admin',
      `Restored database from verified backup (previousSchema=${String(swap.previousSchemaVersion)}, restoredSchema=${String(swap.restoredSchemaVersion)}, safety=${swap.safetyBackupName})`,
    );

    return c.json(
      {
        restored: true,
        safetyBackupName: swap.safetyBackupName,
        previousSchemaVersion: swap.previousSchemaVersion,
        restoredSchemaVersion: swap.restoredSchemaVersion,
      },
      200,
      { 'Cache-Control': 'no-store' },
    );
  });

  routes.delete('/admin/backup/restore/:token', requireAuth, requireAdmin, (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401);
    }
    restoreTokens.cancel(c.req.param('token') ?? '', session.user.id);
    return c.json({ cancelled: true }, 200, { 'Cache-Control': 'no-store' });
  });

  return routes;
}

async function safeFormData(c: Context<AppEnv>): Promise<FormData | null> {
  try {
    return await c.req.formData();
  } catch {
    return null;
  }
}
