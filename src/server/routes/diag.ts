import path from 'node:path';
import { Hono } from 'hono';
import { collectDbDiagnosticsHealth } from '../../core/diagnostics/health.js';
import { requireAuth } from '../middleware/auth.js';
import { APP_VERSION, type AppEnv, type ServerDependencies } from '../types.js';

/** Creates `/healthz` (unauthenticated liveness) and `/diag` (authenticated scrubbed diagnostics). */
export function createDiagRoutes(deps: ServerDependencies): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const startedAtMs = deps.startedAtMs ?? Date.now();
  const nowFn = deps.now ?? (() => new Date());

  routes.get('/healthz', (c) => {
    return c.json({
      status: 'ok',
      version: APP_VERSION,
    });
  });

  routes.get('/diag', requireAuth, (c) => {
    const uptimeSeconds = Math.max(0, (nowFn().getTime() - startedAtMs) / 1000);
    const logFilePath =
      deps.config.dbPath !== ':memory:'
        ? path.join(path.dirname(deps.config.dbPath), 'gigdocket.log')
        : undefined;
    const extraSecrets = deps.config.inviteBootstrapToken
      ? [deps.config.inviteBootstrapToken]
      : [];
    const originHost = (() => {
      try {
        return new URL(deps.config.appOrigin).hostname;
      } catch {
        return null;
      }
    })();

    const health = collectDbDiagnosticsHealth({
      db: deps.db,
      dbPath: deps.config.dbPath,
      logFilePath,
      scrubOptions: {
        extraSecrets,
        hostnames: originHost ? [originHost] : undefined,
      },
    });

    const snapshot = deps.logger.buildDiagnosticsSnapshot({
      version: APP_VERSION,
      uptimeSeconds,
      dbStatus: deps.dbStatus,
      lastCrashLog: deps.readLastCrashLog?.() ?? null,
      schemaVersion: health.schemaVersion,
      quickCheck: health.quickCheck,
      corruptFileCount: health.corruptFileCount,
      recentLogFileTail: health.recentLogFileTail,
    });
    return c.json(snapshot);
  });

  return routes;
}
