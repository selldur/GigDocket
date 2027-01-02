import type { DatabaseSync } from 'node:sqlite';
import type {
  AppConfig,
  AppLogger,
  AuthenticatedSession,
  AuthService,
} from '../core/index.js';

/** Single-source application version reported by /healthz and /diag. */
export const APP_VERSION = '2.1.0';
export { SESSION_COOKIE_NAME } from '../core/index.js';

/** Result of evaluating a rate-limit bucket. */
export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
  readonly remaining: number;
}

/** Bounded sliding-window rate limiter for login and password protection. */
export interface LoginRateLimiter {
  checkAndConsume(key: string, maxOverride?: number): RateLimitDecision;
  reset(key: string): void;
}

/** Hono context environment bindings for GigDocket. */
export interface AppEnv {
  Variables: {
    session: AuthenticatedSession | null;
    authMethod: 'cookie' | 'bearer' | null;
  };
}

/** Explicit dependencies injected into the Hono app factory.
 * `db` and `auth` are mutable so a verified backup restore can atomically
 * rebind the live data layer without restarting the process. */
export interface ServerDependencies {
  config: AppConfig;
  db: DatabaseSync;
  auth: AuthService;
  readonly logger: AppLogger;
  readonly dbStatus: 'ok' | 'recovered' | 'error';
  readonly startedAtMs?: number;
  readonly now?: () => Date;
  readonly rateLimiter?: LoginRateLimiter;
  readonly staticDir?: string;
  readonly receiptRoot?: string;
  readonly readLastCrashLog?: () => string | null;
  /** Called after a successful restore so the entrypoint can swap its shutdown handle. */
  readonly onDatabaseRestored?: (newDb: DatabaseSync, newAuth: AuthService) => void;
  /** Called when both restore and automatic rollback fail, leaving no live DB handle. */
  readonly onFatalRestoreFailure?: () => void;
}
