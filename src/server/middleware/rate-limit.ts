import type { LoginRateLimiter, RateLimitDecision } from '../types.js';

export type { LoginRateLimiter, RateLimitDecision };

/** Options for configuring createLoginRateLimiter. */
export interface LoginRateLimiterOptions {
  readonly maxAttempts?: number;
  readonly windowMs?: number;
  readonly maxKeys?: number;
  readonly now?: () => Date;
}

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_MAX_KEYS = 2000;

/**
 * Creates a bounded in-memory sliding-window rate limiter for login endpoints.
 * Evicts expired timestamps on every check and caps stored keys to `maxKeys`.
 */
export function createLoginRateLimiter(
  options: LoginRateLimiterOptions = {},
): LoginRateLimiter {
  const defaultMaxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
  const windowMs = Math.max(1000, options.windowMs ?? DEFAULT_WINDOW_MS);
  const maxKeys = Math.max(16, options.maxKeys ?? DEFAULT_MAX_KEYS);
  const nowFn = options.now ?? (() => new Date());
  const buckets = new Map<string, number[]>();

  function checkAndConsume(key: string, maxOverride?: number): RateLimitDecision {
    const maxAttempts = Math.max(1, maxOverride ?? defaultMaxAttempts);
    const nowMs = nowFn().getTime();
    const cutoff = nowMs - windowMs;

    const existing = buckets.get(key) ?? [];
    const recent = existing.filter((ts) => ts > cutoff);

    if (recent.length >= maxAttempts) {
      buckets.set(key, recent);
      const oldest = recent[0] ?? nowMs;
      const retryAfterMs = Math.max(1000, oldest + windowMs - nowMs);
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
        remaining: 0,
      };
    }

    if (!buckets.has(key) && buckets.size >= maxKeys) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey !== undefined) {
        buckets.delete(oldestKey);
      }
    }

    recent.push(nowMs);
    buckets.set(key, recent);

    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, maxAttempts - recent.length),
    };
  }

  function reset(key: string): void {
    buckets.delete(key);
  }

  return {
    checkAndConsume,
    reset,
  };
}

/**
 * Extracts the client IP safely. When `trustProxy` is false, ignores all
 * forwarded headers and returns `'local'`. When true, prefers the rightmost
 * `x-forwarded-for` entry appended by the trusted proxy, falling back to `x-real-ip`.
 */
export function extractClientIp(headers: Headers, trustProxy: boolean): string {
  if (!trustProxy) {
    return 'local';
  }

  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    const parts = forwarded
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    const rightmost = parts[parts.length - 1];
    if (rightmost) {
      return rightmost;
    }
  }

  const realIp = headers.get('x-real-ip')?.trim();
  if (realIp && realIp.length > 0) {
    return realIp;
  }

  return 'local';
}
