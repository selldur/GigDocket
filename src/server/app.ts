import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { sessionMiddleware } from './middleware/auth.js';
import { csrfOriginMiddleware } from './middleware/csrf.js';
import { securityHeadersMiddleware } from './middleware/security.js';
import { createAdminBackupRoutes } from './routes/adminBackup.js';
import { createAuthRoutes } from './routes/auth.js';
import { createDiagRoutes } from './routes/diag.js';
import { createExpensesRoutes } from './routes/expenses.js';
import { createExportRoutes } from './routes/export.js';
import { createImportRoutes } from './routes/import.js';
import { createInsightsRoutes } from './routes/insights.js';
import { createMaintenanceRoutes } from './routes/maintenance.js';
import { createPlatformsRoutes } from './routes/platforms.js';
import { createPreferencesRoutes } from './routes/preferences.js';
import { createReceiptRoutes } from './routes/receipts.js';
import { createShiftsRoutes } from './routes/shifts.js';
import { createSummaryRoutes } from './routes/summary.js';
import { createVehiclesRoutes } from './routes/vehicles.js';
import type { AppEnv, ServerDependencies } from './types.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

/**
 * Pure Hono application factory wiring security headers, Origin/CSRF checks,
 * session loading, auth/ledger/diagnostics routes, optional static PWA serving,
 * and scrubbed error handling.
 */
export function createApp(deps: ServerDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', securityHeadersMiddleware());
  app.use('/api/*', sessionMiddleware(() => deps.auth));
  app.use('/diag', sessionMiddleware(() => deps.auth, { readOnly: true }));
  app.use('*', csrfOriginMiddleware(deps.config.appOrigin, deps.logger));

  const jsonBodyLimit = bodyLimit({
    maxSize: 16 * 1024,
    onError: (c) =>
      c.json(
        { error: 'PAYLOAD_TOO_LARGE', message: 'Request body too large' },
        413,
      ),
  });

  const importBodyLimit = bodyLimit({
    maxSize: 10 * 1024 * 1024,
    onError: (c) =>
      c.json(
        {
          error: 'PAYLOAD_TOO_LARGE',
          message: 'Import file is too large (10 MB maximum)',
        },
        413,
      ),
  });

  const restoreBodyLimit = bodyLimit({
    maxSize: 50 * 1024 * 1024,
    onError: (c) =>
      c.json(
        {
          error: 'PAYLOAD_TOO_LARGE',
          message: 'Backup file is too large (50 MB maximum)',
        },
        413,
      ),
  });

  app.use('/api/*', async (c, next) => {
    if (
      c.req.method.toUpperCase() === 'POST' &&
      /^\/api\/expenses\/[^/]+\/receipt$/.test(c.req.path)
    ) {
      await next();
      return;
    }
    if (
      c.req.method.toUpperCase() === 'POST' &&
      c.req.path === '/api/admin/backup/restore/inspect'
    ) {
      return restoreBodyLimit(c, next);
    }
    if (
      c.req.method.toUpperCase() === 'POST' &&
      /^\/api\/import\/(?:parse|preview|commit)$/.test(c.req.path)
    ) {
      return importBodyLimit(c, next);
    }
    return jsonBodyLimit(c, next);
  });

  app.route('/api/auth', createAuthRoutes(deps));
  app.route('/api', createAdminBackupRoutes(deps));
  app.route('/api', createVehiclesRoutes(deps));
  app.route('/api', createPlatformsRoutes(deps));
  app.route('/api', createMaintenanceRoutes(deps));
  app.route('/api', createExportRoutes(deps));
  app.route('/api', createImportRoutes(deps));
  app.route('/api', createInsightsRoutes(deps));
  app.route('/api', createReceiptRoutes(deps));
  app.route('/api', createPreferencesRoutes(deps));
  app.route('/api', createShiftsRoutes(deps));
  app.route('/api', createExpensesRoutes(deps));
  app.route('/api', createSummaryRoutes(deps));
  app.route('/', createDiagRoutes(deps));

  if (deps.staticDir && fs.existsSync(deps.staticDir)) {
    const realStaticRoot = fs.realpathSync(deps.staticDir);
    app.get('*', async (c) => {
      const reqPath = c.req.path;
      if (
        reqPath.startsWith('/api/') ||
        reqPath === '/api' ||
        reqPath === '/diag' ||
        reqPath === '/healthz'
      ) {
        return c.json({ error: 'NOT_FOUND', message: 'Not found' }, 404);
      }

      const rawPathname = new URL(c.req.url).pathname;
      const resolved = await resolveSafeStaticFile(realStaticRoot, rawPathname);
      if (!resolved) {
        return c.json({ error: 'NOT_FOUND', message: 'Not found' }, 404);
      }

      const bytes = await fsp.readFile(resolved.filePath);
      const cacheControl = rawPathname.startsWith('/assets/')
        ? 'public, max-age=31536000, immutable'
        : resolved.filePath.endsWith('index.html') ||
            resolved.filePath.endsWith('manifest.webmanifest') ||
            resolved.filePath.endsWith('sw.js')
          ? 'no-cache'
          : 'public, max-age=86400';

      return c.body(bytes, 200, {
        'Content-Type': resolved.contentType,
        'Cache-Control': cacheControl,
      });
    });
  }

  app.onError((err, c) => {
    const message = err instanceof Error ? err.message : String(err);
    deps.logger.error(
      'http',
      `Unhandled error on ${c.req.method} ${c.req.path}: ${message}`,
    );
    return c.json(
      {
        error: 'INTERNAL_ERROR',
        message: 'Internal server error',
      },
      500,
    );
  });

  app.notFound((c) => {
    return c.json(
      {
        error: 'NOT_FOUND',
        message: 'Not found',
      },
      404,
    );
  });

  return app;
}

async function resolveSafeStaticFile(
  realRoot: string,
  reqPath: string,
): Promise<{ filePath: string; contentType: string } | null> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(reqPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;

  const trimmed = decoded.replace(/^\/+/, '');
  const candidate = path.resolve(realRoot, trimmed);

  // Strict containment check prevents ../ path traversal outside staticDir.
  if (candidate !== realRoot && !candidate.startsWith(`${realRoot}${path.sep}`)) {
    return null;
  }

  try {
    const stats = await fsp.stat(candidate);
    if (stats.isFile()) {
      const realCandidate = await fsp.realpath(candidate);
      if (
        realCandidate !== realRoot &&
        !realCandidate.startsWith(`${realRoot}${path.sep}`)
      ) {
        return null;
      }
      const ext = path.extname(realCandidate).toLowerCase();
      return {
        filePath: realCandidate,
        contentType: MIME_TYPES[ext] ?? 'application/octet-stream',
      };
    }
  } catch {
    // Fall through to SPA fallback check below.
  }

  // SPA fallback only for extension-less routes (e.g. /, /shifts, /expenses).
  if (!path.extname(trimmed)) {
    const indexPath = path.join(realRoot, 'index.html');
    try {
      const indexStats = await fsp.stat(indexPath);
      if (indexStats.isFile()) {
        return {
          filePath: indexPath,
          contentType: 'text/html; charset=utf-8',
        };
      }
    } catch {
      return null;
    }
  }

  return null;
}
