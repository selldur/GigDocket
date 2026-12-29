import { Hono } from 'hono';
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
    const snapshot = deps.logger.buildDiagnosticsSnapshot({
      version: APP_VERSION,
      uptimeSeconds,
      dbStatus: deps.dbStatus,
      lastCrashLog: deps.readLastCrashLog?.() ?? null,
    });
    return c.json(snapshot);
  });

  return routes;
}
