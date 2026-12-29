import fs from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import {
  closeDatabase,
  createAuthService,
  createLogger,
  openDatabase,
  parseEnvConfig,
  resolveCrashLogPath,
  resolveReceiptRoot,
  scrubSensitiveText,
  type AppConfig,
} from '../core/index.js';
import { createApp } from './app.js';
import { APP_VERSION } from './types.js';

const CRASH_READ_MAX_CHARS = 2000;
const SESSION_PRUNE_INTERVAL_MS = 60 * 60 * 1000;
const SHUTDOWN_FORCE_MS = 5000;

function runDiagnosticsCli(): void {
  const extraSecrets: string[] = [];
  if (process.env.INVITE_BOOTSTRAP_TOKEN) {
    extraSecrets.push(process.env.INVITE_BOOTSTRAP_TOKEN);
  }

  let configStatus: 'valid' | 'invalid' = 'valid';
  let dbPath = process.env.DB_PATH || '/data/gigdocket.db';
  let logLevel: AppConfig['logLevel'] = 'info';
  let originHost: string | null = null;

  try {
    const cfg = parseEnvConfig(process.env);
    dbPath = cfg.dbPath;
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
  const lastCrashLog = readScrubbedCrashLog(
    dbPath,
    extraSecrets,
    originHost ? [originHost] : [],
  );
  const hasLastCrashLog = lastCrashLog !== null;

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
  });

  process.stdout.write(
    `${JSON.stringify({ configStatus, hasLastCrashLog, ...snapshot }, null, 2)}\n`,
  );
}

function startServer(): void {
  const config = parseEnvConfig(process.env);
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
  const logFilePath =
    config.dbPath !== ':memory:'
      ? path.join(path.dirname(config.dbPath), 'gigdocket.log')
      : undefined;

  const logger = createLogger({
    level: config.logLevel,
    logFilePath,
    writeToStdout: true,
    scrubOptions: {
      extraSecrets,
      hostnames: originHostnames.length > 0 ? originHostnames : undefined,
    },
  });

  const dbResult = openDatabase(config.dbPath, logger);
  const dbStatus = dbResult.recoveredFromCorrupt ? 'recovered' : 'ok';
  const auth = createAuthService(dbResult.db, {
    bootstrapToken: config.inviteBootstrapToken,
    logger,
  });

  const prunedOnStart = auth.pruneExpiredSessions();
  if (prunedOnStart > 0) {
    logger.info('auth', `Pruned ${prunedOnStart} expired session(s) at startup`);
  }

  const pruneTimer = setInterval(() => {
    try {
      auth.pruneExpiredSessions();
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

  const app = createApp({
    config,
    db: dbResult.db,
    auth,
    logger,
    dbStatus,
    startedAtMs: Date.now(),
    staticDir,
    receiptRoot: resolveReceiptRoot(config.dbPath),
    readLastCrashLog: () =>
      readScrubbedCrashLog(config.dbPath, extraSecrets, originHostnames),
  });

  const server = serve({
    fetch: app.fetch,
    port: config.port,
  });

  logger.info(
    'server',
    `GigDocket v${APP_VERSION} listening on port ${config.port} (origin=${config.appOrigin})`,
  );

  let shuttingDown = false;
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
        closeDatabase(dbResult.db);
      } catch {
        // Best-effort DB close before forced exit.
      }
      process.exit(0);
    }, SHUTDOWN_FORCE_MS);
    forceTimer.unref();

    server.close(() => {
      clearTimeout(forceTimer);
      try {
        closeDatabase(dbResult.db);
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
    writeScrubbedCrashLog(config.dbPath, err, extraSecrets, originHostnames);
    try {
      closeDatabase(dbResult.db);
    } catch {
      // Best-effort DB close before crash exit.
    }
    process.exit(1);
  });

  process.on('unhandledRejection', (reason) => {
    const msg = reason instanceof Error ? reason.message : String(reason);
    logger.error('server', `Unhandled rejection: ${msg}`);
    writeScrubbedCrashLog(config.dbPath, reason, extraSecrets, originHostnames);
    try {
      closeDatabase(dbResult.db);
    } catch {
      // Best-effort DB close before crash exit.
    }
    process.exit(1);
  });
}

function readScrubbedCrashLog(
  dbPath: string,
  extraSecrets: readonly string[],
  hostnames: readonly string[],
): string | null {
  try {
    const crashPath = resolveCrashLogPath(dbPath);
    if (!fs.existsSync(crashPath)) return null;
    const raw = fs.readFileSync(crashPath, 'utf8').slice(0, CRASH_READ_MAX_CHARS).trim();
    if (!raw) return null;
    return scrubSensitiveText(raw, { extraSecrets, hostnames });
  } catch {
    return null;
  }
}

function writeScrubbedCrashLog(
  dbPath: string,
  reason: unknown,
  extraSecrets: readonly string[],
  hostnames: readonly string[],
): void {
  try {
    const crashPath = resolveCrashLogPath(dbPath);
    fs.mkdirSync(path.dirname(crashPath), { recursive: true });
    const raw =
      reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
    const scrubbed = scrubSensitiveText(raw, { extraSecrets, hostnames });
    const line = `[${new Date().toISOString()}] [FATAL] [server] ${scrubbed}\n`;
    const tmpPath = `${crashPath}.tmp`;
    fs.writeFileSync(tmpPath, line, 'utf8');
    fs.renameSync(tmpPath, crashPath);
  } catch {
    // Crash logger must never throw inside a fatal handler.
  }
}

if (process.argv.includes('--diagnostics')) {
  runDiagnosticsCli();
} else {
  startServer();
}
