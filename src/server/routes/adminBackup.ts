import { Hono } from 'hono';
import { createDatabaseSnapshot } from '../../core/db/backup.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import type { AppEnv, ServerDependencies } from '../types.js';

/** Creates the admin-only SQLite snapshot backup route under `/api/admin/backup`. */
export function createAdminBackupRoutes(deps: ServerDependencies): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get('/admin/backup', requireAuth, requireAdmin, (c) => {
    const now = deps.now ? deps.now() : new Date();
    const dateStamp = now.toISOString().slice(0, 10);
    const filename = `gigdocket-backup-${dateStamp}.db`;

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

  return routes;
}
