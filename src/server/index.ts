import fs from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { collectDbDiagnosticsHealth } from '../core/diagnostics/health.js';
import {
  DEFAULT_DB_PATH,
  closeDatabase,
  createAuthService,
  createLogger,
  openDatabase,
  parseEnvConfig,
  readLastCrashLogSync,
  resolveCrashLogPath,
  resolveEffectiveDbPath,
  resolveLogFilePath,
  resolveReceiptRoot,
  writeCrashLogSync,
  type AppConfig,
} from '../core/index.js';
import { createApp } from './app.js';
import { APP_VERSION } from './types.js';

const CRASH_READ_MAX_BYTES = 2048;
const SESSION_PRUNE_INTERVAL_MS = 60 * 60 * 1000;
const SHUTDOWN_FORCE_MS = 5000;

function runDiagnosticsCli(): void {
  const extraSecrets: string[] = [];
  if (process.env.INVITE_BOOTSTRAP_TOKEN) {
    extraSecrets.push(process.env.INVITE_BOOTSTRAP_TOKEN);
  }

  const hasExplicitDbPath = Boolean(process.env.DB_PATH && process.env.DB_PATH.trim().length > 0);
  let configStatus: 'valid' | 'invalid' = 'valid';
  let dbPath = resolveEffectiveDbPath(
    process.env.DB_PATH?.trim() || DEFAULT_DB_PATH,
    hasExplicitDbPath,
  ).dbPath;
  let logLevel: AppConfig['logLevel'] = 'info';
  let originHost: string | null = null;

  try {
    const cfg = parseEnvConfig(process.env);
    dbPath = resolveEffectiveDbPath(cfg.dbPath, hasExplicitDbPath).dbPath;
    logLevel = cfg.logLevel;
    originHost = new URL(cfg.appOrigin).hostname;
  } catch {
    configStatus = 'invalid';
  }

  const logger = createLogger({
    level: logLevel,
    scrubOptions: {
      extraSecrets,
      hostnames: originHost ? [originHost] : undefined,
    },
  });

  const dbExists = dbPath !== ':memory:' && fs.existsSync(dbPath);
  const logFilePath = resolveLogFilePath(dbPath);
  const hostnames = originHost ? [originHost] : undefined;
  const lastCrashLog = readLastCrashLogSync(
    resolveCrashLogPath(dbPath),
    { extraSecrets, hostnames },
    CRASH_READ_MAX_BYTES,
  );
  const hasLastCrashLog = lastCrashLog !== null;
  const health = collectDbDiagnosticsHealth({
    dbPath,
    logFilePath,
    scrubOptions: { extraSecrets, hostnames },
  });

  if (configStatus === 'invalid') {
    logger.warn(
      'diag',
      'Runtime env config is incomplete or invalid (APP_ORIGIN missing/invalid)',
    );
  }
  logger.info(
    'diag',
    `Read-only diagnostics check (dbExists=${String(dbExists)}, hasLastCrashLog=${String(hasLastCrashLog)})`,
  );

  const snapshot = logger.buildDiagnosticsSnapshot({
    version: APP_VERSION,
    uptimeSeconds: process.uptime(),
    dbStatus: dbExists ? 'ok' : 'error',
    lastCrashLog,
    schemaVersion: health.schemaVersion,
    quickCheck: health.quickCheck,
    corruptFileCount: health.corruptFileCount,
    recentLogFileTail: health.recentLogFileTail,
  });

  process.stdout.write(
    `${JSON.stringify({ configStatus, hasLastCrashLog, ...snapshot }, null, 2)}\n`,
  );
}

function startServer(): void {
  const hasExplicitDbPath = Boolean(process.env.DB_PATH && process.env.DB_PATH.trim().length > 0);
  const rawConfig = parseEnvConfig(process.env);
  const resolvedDb = resolveEffectiveDbPath(rawConfig.dbPath, hasExplicitDbPath);
  const config: AppConfig = { ...rawConfig, dbPath: resolvedDb.dbPath };
  const extraSecrets = config.inviteBootstrapToken
    ? [config.inviteBootstrapToken]
    : [];
  const originHost = (() => {
    try {
      return new URL(config.appOrigin).hostname;
    } catch {
      return null;
    }
  })();

  const originHostnames = originHost ? [originHost] : [];
  const logFilePath = resolveLogFilePath(config.dbPath);

  const logger = createLogger({
    level: config.logLevel,
    logFilePath,
    writeToStdout: true,
    scrubOptions: {
      extraSecrets,
      hostnames: originHostnames.length > 0 ? originHostnames : undefined,
    },
  });

  if (resolvedDb.usedLegacyFallback) {
    logger.info(
      'db',
      'Detected existing legacy gigdocket.db while DB_PATH is unset; continuing with legacy database path.',
    );
  }

  const dbResult = openDatabase(config.dbPath, logger);
  const dbStatus = dbResult.recoveredFromCorrupt ? 'recovered' : 'ok';
  let liveDb = dbResult.db;
  let liveAuth = createAuthService(liveDb, {
    bootstrapToken: config.inviteBootstrapToken,
    logger,
  });

  const prunedOnStart = liveAuth.pruneExpiredSessions();
  if (prunedOnStart > 0) {
    logger.info('auth', `Pruned ${prunedOnStart} expired session(s) at startup`);
  }

  const pruneTimer = setInterval(() => {
    try {
      liveAuth.pruneExpiredSessions();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.warn('auth', `Periodic session prune failed: ${msg}`);
    }
  }, SESSION_PRUNE_INTERVAL_MS);
  pruneTimer.unref();

  const candidateStaticDir = path.resolve(process.cwd(), 'dist/web');
  const staticDir = fs.existsSync(candidateStaticDir)
    ? candidateStaticDir
    : undefined;

  let shuttingDown = false;

  const app = createApp({
    config,
    db: liveDb,
    auth: liveAuth,
    logger,
    dbStatus,
    startedAtMs: Date.now(),
    staticDir,
    receiptRoot: resolveReceiptRoot(config.dbPath),
    onDatabaseRestored: (newDb, newAuth) => {
      liveDb = newDb;
      liveAuth = newAuth;
    },
    onFatalRestoreFailure: () => {
      if (shuttingDown) return;
      shuttingDown = true;
      clearInterval(pruneTimer);
      const fatalErr = new Error(
        'Database restore and automatic rollback both failed; exiting for clean container restart',
      );
      logger.error('server', fatalErr.message);
      writeCrashLogSync(resolveCrashLogPath(config.dbPath), fatalErr, {
        extraSecrets,
        hostnames: originHostnames.length > 0 ? originHostnames : undefined,
      });
      // Brief delay lets the HTTP 500 response flush to the admin client before exit.
      const exitTimer = setTimeout(() => {
        process.exit(1);
      }, 150);
      exitTimer.unref();
    },
    readLastCrashLog: () =>
      readLastCrashLogSync(
        resolveCrashLogPath(config.dbPath),
        {
          extraSecrets,
          hostnames: originHostnames.length > 0 ? originHostnames : undefined,
        },
        CRASH_READ_MAX_BYTES,
      ),
  });

  const server = serve({
    fetch: app.fetch,
    port: config.port,
  });

  logger.info(
    'server',
    `HiveDocket v${APP_VERSION} listening on port ${config.port} (origin=${config.appOrigin})`,
  );

  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(pruneTimer);
    logger.info('server', `Received ${signal}; shutting down cleanly`);

    const forceTimer = setTimeout(() => {
      if (
        'closeAllConnections' in server &&
        typeof server.closeAllConnections === 'function'
      ) {
        server.closeAllConnections();
      }
      try {
        closeDatabase(liveDb);
      } catch {
        // Best-effort DB close before forced exit.
      }
      process.exit(0);
    }, SHUTDOWN_FORCE_MS);
    forceTimer.unref();

    server.close(() => {
      clearTimeout(forceTimer);
      try {
        closeDatabase(liveDb);
      } catch {
        // Best-effort DB close on clean exit.
      }
      process.exit(0);
    });

    if (
      'closeIdleConnections' in server &&
      typeof server.closeIdleConnections === 'function'
    ) {
      server.closeIdleConnections();
    }
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  process.on('uncaughtException', (err) => {
    logger.error('server', `Uncaught exception: ${err.message}`);
    writeCrashLogSync(resolveCrashLogPath(config.dbPath), err, {
      extraSecrets,
      hostnames: originHostnames.length > 0 ? originHostnames : undefined,
    });
    try {
      closeDatabase(liveDb);
    } catch {
      // Best-effort DB close before crash exit.
    }
    process.exit(1);
  });

  process.on('unhandledRejection', (reason) => {
    const msg = reason instanceof Error ? reason.message : String(reason);
    logger.error('server', `Unhandled rejection: ${msg}`);
    writeCrashLogSync(resolveCrashLogPath(config.dbPath), reason, {
      extraSecrets,
      hostnames: originHostnames.length > 0 ? originHostnames : undefined,
    });
    try {
      closeDatabase(liveDb);
    } catch {
      // Best-effort DB close before crash exit.
    }
    process.exit(1);
  });
}

if (process.argv.includes('--diagnostics')) {
  runDiagnosticsCli();
} else {
  startServer();
}
