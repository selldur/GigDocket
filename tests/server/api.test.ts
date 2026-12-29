import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import {
  closeDatabase,
  createAuthService,
  createLogger,
  openDatabase,
  parseEnvConfig,
} from '../../src/core/index.js';
import { createApp } from '../../src/server/app.js';
import { extractClientIp } from '../../src/server/middleware/rate-limit.js';
import { APP_VERSION, SESSION_COOKIE_NAME } from '../../src/server/types.js';

const APP_ORIGIN = 'http://localhost:3000';
const BOOTSTRAP_TOKEN = 'test-bootstrap-token-987654';
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-api-test-'));
  tempDirs.push(dir);
  return dir;
}

function cookieFromResponse(res: Response): string {
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(setCookie);
  return match?.[1] ? `${SESSION_COOKIE_NAME}=${match[1]}` : '';
}

function createTestServer(options: { staticDir?: string; trustProxy?: boolean } = {}) {
  const dir = makeTempDir();
  const dbPath = path.join(dir, 'gigdocket.db');
  const { db } = openDatabase(dbPath);
  const logger = createLogger({
    level: 'debug',
    scrubOptions: { extraSecrets: [BOOTSTRAP_TOKEN] },
  });
  const config = parseEnvConfig({
    APP_ORIGIN,
    COOKIE_SECURE: 'false',
    TRUST_PROXY: options.trustProxy ? 'true' : 'false',
    PORT: '3000',
    DB_PATH: dbPath,
    LOG_LEVEL: 'debug',
    INVITE_BOOTSTRAP_TOKEN: BOOTSTRAP_TOKEN,
  });
  const auth = createAuthService(db, {
    bootstrapToken: BOOTSTRAP_TOKEN,
    logger,
  });
  const app = createApp({
    config,
    db,
    auth,
    logger,
    dbStatus: 'ok',
    staticDir: options.staticDir,
    readLastCrashLog: () => null,
  });

  return { app, db, auth, dir };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Server health, version parity, security headers & diagnostics', () => {
  it('matches package.json version on /healthz and applies strict security headers', async () => {
    const { app, db } = createTestServer();
    try {
      const pkg = JSON.parse(
        fs.readFileSync(path.resolve('package.json'), 'utf8'),
      ) as { version: string };
      expect(APP_VERSION).toBe(pkg.version);

      const res = await app.request('/healthz');
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: 'ok', version: APP_VERSION });
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('x-frame-options')).toBe('DENY');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
      expect(res.headers.get('permissions-policy')).toBe(
        'camera=(), microphone=(), geolocation=()',
      );
      expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
      expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    } finally {
      closeDatabase(db);
    }
  });

  it('protects /diag with read-only auth and sets Cache-Control: no-store', async () => {
    const { app, db } = createTestServer();
    try {
      const unauth = await app.request('/diag');
      expect(unauth.status).toBe(401);
      expect(unauth.headers.get('cache-control')).toBe('no-store');

      const boot = await app.request('/api/auth/bootstrap', {
        method: 'POST',
        headers: {
          Origin: APP_ORIGIN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          username: 'admin1',
          password: 'correct-horse-battery-staple',
          bootstrapToken: BOOTSTRAP_TOKEN,
        }),
      });
      expect(boot.status).toBe(201);
      const cookie = cookieFromResponse(boot);

      const diag = await app.request('/diag', {
        headers: { Cookie: cookie },
      });
      expect(diag.status).toBe(200);
      expect(diag.headers.get('cache-control')).toBe('no-store');
      const body = (await diag.json()) as { version: string; dbStatus: string };
      expect(body.version).toBe(APP_VERSION);
      expect(body.dbStatus).toBe('ok');
    } finally {
      closeDatabase(db);
    }
  });

  it('runs --diagnostics CLI without leaking bootstrap secrets', () => {
    const output = execFileSync(
      process.execPath,
      ['./node_modules/tsx/dist/cli.mjs', 'src/server/index.ts', '--diagnostics'],
      {
        env: {
          PATH: process.env.PATH,
          APP_ORIGIN,
          DB_PATH: ':memory:',
          INVITE_BOOTSTRAP_TOKEN: BOOTSTRAP_TOKEN,
        },
        encoding: 'utf8',
      },
    );
    expect(output).not.toContain(BOOTSTRAP_TOKEN);
    const parsed = JSON.parse(output) as { configStatus: string; version: string };
    expect(parsed.configStatus).toBe('valid');
    expect(parsed.version).toBe(APP_VERSION);
  });
});

describe('CSRF, body limits, rate limiting & IP extraction', () => {
  it('blocks mismatched Origin, non-JSON mutations, and >16KB JSON payloads', async () => {
    const { app, db } = createTestServer();
    try {
      const badOrigin = await app.request('/api/auth/login', {
        method: 'POST',
        headers: {
          Origin: 'https://evil.example',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ username: 'a', password: 'b' }),
      });
      expect(badOrigin.status).toBe(403);

      const badType = await app.request('/api/auth/login', {
        method: 'POST',
        headers: {
          Origin: APP_ORIGIN,
          'Content-Type': 'text/plain',
        },
        body: 'hello',
      });
      expect(badType.status).toBe(415);

      const huge = await app.request('/api/auth/login', {
        method: 'POST',
        headers: {
          Origin: APP_ORIGIN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ username: 'a', password: 'x'.repeat(20_000) }),
      });
      expect(huge.status).toBe(413);
    } finally {
      closeDatabase(db);
    }
  });

  it('rate-limits repeated login attempts with 429 and Retry-After', async () => {
    const { app, db } = createTestServer();
    try {
      for (let i = 0; i < 5; i += 1) {
        const res = await app.request('/api/auth/login', {
          method: 'POST',
          headers: {
            Origin: APP_ORIGIN,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            username: 'ghost',
            password: 'wrong-password-1234',
          }),
        });
        expect(res.status).toBe(401);
      }

      const blocked = await app.request('/api/auth/login', {
        method: 'POST',
        headers: {
          Origin: APP_ORIGIN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          username: 'ghost',
          password: 'wrong-password-1234',
        }),
      });
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    } finally {
      closeDatabase(db);
    }
  });

  it('extracts rightmost x-forwarded-for only when trustProxy is true', () => {
    const headers = new Headers({
      'x-forwarded-for': '203.0.113.10, 198.51.100.7',
      'x-real-ip': '192.0.2.5',
    });
    expect(extractClientIp(headers, false)).toBe('local');
    expect(extractClientIp(headers, true)).toBe('198.51.100.7');
    expect(extractClientIp(new Headers({ 'x-real-ip': '192.0.2.5' }), true)).toBe(
      '192.0.2.5',
    );
    expect(extractClientIp(new Headers(), true)).toBe('local');
  });
});

describe('End-to-end API flow & safe static serving', () => {
  it('supports shifts, live shifts, expenses, summary, insights & tax exports', async () => {
    const { app, db } = createTestServer();
    try {
      const boot = await app.request('/api/auth/bootstrap', {
        method: 'POST',
        headers: {
          Origin: APP_ORIGIN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          username: 'driver1',
          password: 'correct-horse-battery-staple',
          bootstrapToken: BOOTSTRAP_TOKEN,
        }),
      });
      const cookie = cookieFromResponse(boot);
      const authHeaders = {
        Origin: APP_ORIGIN,
        Cookie: cookie,
        'Content-Type': 'application/json',
      };

      const start = await app.request('/api/shifts/active', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          startedAt: '2026-12-28T10:00:00.000Z',
        }),
      });
      expect(start.status).toBe(201);
      const startBody = (await start.json()) as {
        activeShift: { startOdometer: number | null };
      };
      expect(startBody.activeShift.startOdometer).toBeNull();

      const setStartOdo = await app.request('/api/shifts/active', {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ startOdometer: 1000 }),
      });
      expect(setStartOdo.status).toBe(200);
      const patchBody = (await setStartOdo.json()) as {
        activeShift: { startOdometer: number | null };
      };
      expect(patchBody.activeShift.startOdometer).toBe(1000);

      const end = await app.request('/api/shifts/active/end', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          endOdometer: 1040,
          platform: 'Uber',
          grossCents: 8000,
          tipsCents: 2000,
          endedAt: '2026-12-28T12:00:00.000Z',
        }),
      });
      expect(end.status).toBe(201);

      const exp = await app.request('/api/expenses', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          expenseDate: '2026-12-28',
          category: 'fuel',
          amountCents: 3000,
          odometer: 1040,
          fuelGallons: 8,
          isFullTank: true,
        }),
      });
      expect(exp.status).toBe(201);

      const summary = await app.request('/api/summary?from=2026-12-01&to=2026-12-31', {
        headers: { Cookie: cookie },
      });
      expect(summary.status).toBe(200);
      const sumBody = (await summary.json()) as { summary: { netCents: number } };
      expect(sumBody.summary.netCents).toBe(7000);

      const trends = await app.request('/api/insights/trends?months=6', {
        headers: { Cookie: cookie },
      });
      expect(trends.status).toBe(200);

      const csv = await app.request('/api/export/csv?type=shifts&year=2026', {
        headers: { Cookie: cookie },
      });
      expect(csv.status).toBe(200);
      expect(csv.headers.get('content-type')).toContain('text/csv');

      const zip = await app.request('/api/export/packet?year=2026&irsRateCents=70', {
        headers: { Cookie: cookie },
      });
      expect(zip.status).toBe(200);
      expect(zip.headers.get('content-type')).toBe('application/zip');
    } finally {
      closeDatabase(db);
    }
  });

  it('serves static files with proper cache headers and blocks ../ traversal', async () => {
    const staticDir = makeTempDir();
    fs.mkdirSync(path.join(staticDir, 'assets'));
    fs.writeFileSync(path.join(staticDir, 'index.html'), '<html>ok</html>');
    fs.writeFileSync(path.join(staticDir, 'sw.js'), '// sw');
    fs.writeFileSync(path.join(staticDir, 'assets', 'app.js'), 'console.log(1);');

    const { app, db } = createTestServer({ staticDir });
    try {
      const index = await app.request('/shifts');
      expect(index.status).toBe(200);
      expect(index.headers.get('cache-control')).toBe('no-cache');

      const sw = await app.request('/sw.js');
      expect(sw.status).toBe(200);
      expect(sw.headers.get('cache-control')).toBe('no-cache');

      const asset = await app.request('/assets/app.js');
      expect(asset.status).toBe(200);
      expect(asset.headers.get('cache-control')).toBe(
        'public, max-age=31536000, immutable',
      );

      const traversal = await app.request('/%2e%2e/package.json');
      expect(traversal.status).toBe(404);
    } finally {
      closeDatabase(db);
    }
  });
});
