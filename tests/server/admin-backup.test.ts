import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import {
  closeDatabase,
  createAuthService,
  createLogger,
  openDatabase,
  parseEnvConfig,
} from '../../src/core/index.js';
import { sessionMiddleware } from '../../src/server/middleware/auth.js';
import { createAdminBackupRoutes } from '../../src/server/routes/adminBackup.js';
import type { AppEnv, ServerDependencies } from '../../src/server/types.js';
import { SESSION_COOKIE_NAME } from '../../src/server/types.js';

const APP_ORIGIN = 'http://localhost:3000';
const BOOTSTRAP_TOKEN = 'backup-boot-token-123';
const SQLITE_MAGIC = 'SQLite format 3\0';

async function makeTestHarness() {
  const tempDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'gigdocket-admin-backup-'),
  );
  const dbPath = path.join(tempDir, 'gigdocket.db');
  const { db } = openDatabase(dbPath);
  const logger = createLogger({ level: 'error' });
  const config = parseEnvConfig({
    APP_ORIGIN,
    COOKIE_SECURE: 'false',
    TRUST_PROXY: 'false',
    PORT: '3000',
    DB_PATH: dbPath,
    LOG_LEVEL: 'error',
    INVITE_BOOTSTRAP_TOKEN: BOOTSTRAP_TOKEN,
  });
  const auth = createAuthService(db, {
    bootstrapToken: BOOTSTRAP_TOKEN,
    logger,
  });
  const deps: ServerDependencies = {
    config,
    db,
    auth,
    logger,
    dbStatus: 'ok',
    now: () => new Date('2026-12-29T12:00:00.000Z'),
  };

  const app = new Hono<AppEnv>();
  app.use('/api/*', sessionMiddleware(auth));
  app.route('/api', createAdminBackupRoutes(deps));

  const adminUser = await auth.bootstrapAdmin({
    username: 'admin1',
    password: 'admin-strong-password-1',
    bootstrapToken: BOOTSTRAP_TOKEN,
  });
  const adminLogin = await auth.login({
    username: 'admin1',
    password: 'admin-strong-password-1',
  });
  const invite = auth.createInvite(adminUser.id);
  await auth.registerWithInvite({
    username: 'member1',
    password: 'member-strong-password-1',
    inviteToken: invite.token,
  });
  const memberLogin = await auth.login({
    username: 'member1',
    password: 'member-strong-password-1',
  });

  return {
    app,
    db,
    tempDir,
    adminCookie: `${SESSION_COOKIE_NAME}=${adminLogin.sessionToken}`,
    memberCookie: `${SESSION_COOKIE_NAME}=${memberLogin.sessionToken}`,
  };
}

describe('GET /api/admin/backup', () => {
  it('enforces admin auth and streams a verified SQLite snapshot with zero leftover temp files', async () => {
    const { app, db, tempDir, adminCookie, memberCookie } =
      await makeTestHarness();
    try {
      const unauth = await app.request('/api/admin/backup');
      expect(unauth.status).toBe(401);

      const forbidden = await app.request('/api/admin/backup', {
        headers: { Cookie: memberCookie },
      });
      expect(forbidden.status).toBe(403);

      const okRes = await app.request('/api/admin/backup', {
        headers: { Cookie: adminCookie },
      });
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get('content-type')).toBe('application/octet-stream');
      expect(okRes.headers.get('content-disposition')).toBe(
        'attachment; filename="hivedocket-backup-2026-12-29.db"',
      );
      expect(okRes.headers.get('cache-control')).toBe('no-store');
      expect(okRes.headers.get('x-content-type-options')).toBe('nosniff');

      const bodyBytes = Buffer.from(await okRes.arrayBuffer());
      expect(bodyBytes.subarray(0, 16).toString('utf8')).toBe(SQLITE_MAGIC);

      const expectedSha256 = crypto
        .createHash('sha256')
        .update(bodyBytes)
        .digest('hex');
      expect(okRes.headers.get('x-backup-bytes')).toBe(
        String(bodyBytes.byteLength),
      );
      expect(okRes.headers.get('x-backup-sha256')).toBe(expectedSha256);

      const leftovers = fs
        .readdirSync(tempDir)
        .filter((name) => name.startsWith('.gigdocket-backup-'));
      expect(leftovers).toEqual([]);
    } finally {
      closeDatabase(db);
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
