import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import {
  closeDatabase,
  createAuthService,
  createLogger,
  openDatabase,
  parseEnvConfig,
  type AuthService,
} from '../../src/core/index.js';
import { createDatabaseSnapshot } from '../../src/core/db/backup.js';
import { sessionMiddleware } from '../../src/server/middleware/auth.js';
import { createAdminBackupRoutes } from '../../src/server/routes/adminBackup.js';
import type { AppEnv, ServerDependencies } from '../../src/server/types.js';
import { SESSION_COOKIE_NAME } from '../../src/server/types.js';

const APP_ORIGIN = 'http://localhost:3000';
const BOOTSTRAP_TOKEN = 'restore-boot-token-123';

interface Harness {
  app: Hono<AppEnv>;
  deps: ServerDependencies;
  tempDir: string;
  adminCookie: string;
  memberCookie: string;
  restoredEvents: Array<{ db: DatabaseSync; auth: AuthService }>;
  fatalRestoreCount: () => number;
  setLiveDb: (db: DatabaseSync, auth: AuthService) => void;
}

async function makeTestHarness(): Promise<Harness> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-admin-restore-'));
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
  const auth = createAuthService(db, { bootstrapToken: BOOTSTRAP_TOKEN, logger });
  const restoredEvents: Array<{ db: DatabaseSync; auth: AuthService }> = [];
  let fatalRestoreCalls = 0;
  const deps: ServerDependencies = {
    config,
    db,
    auth,
    logger,
    dbStatus: 'ok',
    now: () => new Date('2026-12-29T12:00:00.000Z'),
    onDatabaseRestored: (newDb, newAuth) => {
      restoredEvents.push({ db: newDb, auth: newAuth });
    },
    onFatalRestoreFailure: () => {
      fatalRestoreCalls += 1;
    },
  };

  const app = new Hono<AppEnv>();
  app.use('/api/*', sessionMiddleware(() => deps.auth));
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
    deps,
    tempDir,
    adminCookie: `${SESSION_COOKIE_NAME}=${adminLogin.sessionToken}`,
    memberCookie: `${SESSION_COOKIE_NAME}=${memberLogin.sessionToken}`,
    restoredEvents,
    fatalRestoreCount: () => fatalRestoreCalls,
    setLiveDb: (newDb, newAuth) => {
      deps.db = newDb;
      deps.auth = newAuth;
    },
  };
}

function uploadBackup(app: Hono<AppEnv>, cookie: string, bytes: Buffer): Promise<Response> {
  const form = new FormData();
  form.set('backup', new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' }), 'backup.db');
  return Promise.resolve(
    app.request('/api/admin/backup/restore/inspect', {
      method: 'POST',
      headers: { Origin: APP_ORIGIN, Cookie: cookie },
      body: form,
    }),
  );
}

function makeValidBackupBytes(tempDir: string): Buffer {
  const sourcePath = path.join(tempDir, 'source.db');
  const { db } = openDatabase(sourcePath);
  try {
    db.prepare(
      `INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, 'admin', ?)`,
    ).run('restored-admin', 'restored', 'hash', '2026-12-01T00:00:00.000Z');
    const snapshot = createDatabaseSnapshot(db, sourcePath);
    try {
      return Buffer.from(snapshot.bytes);
    } finally {
      snapshot.cleanup();
    }
  } finally {
    closeDatabase(db);
  }
}

function cleanup(harness: Harness): void {
  try {
    closeDatabase(harness.deps.db);
  } catch {
    // Handle may already be swapped/closed in failure paths.
  }
  fs.rmSync(harness.tempDir, { recursive: true, force: true });
}

describe('POST /api/admin/backup/restore/inspect', () => {
  it('requires admin auth and rejects non-SQLite uploads', async () => {
    const harness = await makeTestHarness();
    try {
      const unauth = await uploadBackup(harness.app, '', Buffer.from('hello'));
      expect(unauth.status).toBe(401);

      const forbidden = await uploadBackup(harness.app, harness.memberCookie, Buffer.from('hello'));
      expect(forbidden.status).toBe(403);

      const bad = await uploadBackup(harness.app, harness.adminCookie, Buffer.from('not sqlite at all........'));
      expect(bad.status).toBe(400);
      expect((await bad.json()) as { error: string }).toMatchObject({ error: 'RESTORE_REJECTED' });
    } finally {
      cleanup(harness);
    }
  });

  it('verifies a valid backup and returns a token + summary', async () => {
    const harness = await makeTestHarness();
    try {
      const res = await uploadBackup(harness.app, harness.adminCookie, makeValidBackupBytes(harness.tempDir));
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        restoreToken: string;
        expiresAt: string;
        summary: { userCount: number; schemaVersion: number };
      };
      expect(body.restoreToken).toMatch(/^[0-9a-f-]{36}$/);
      expect(body.summary.userCount).toBe(1);
      expect(body.summary.schemaVersion).toBeGreaterThanOrEqual(1);
    } finally {
      cleanup(harness);
    }
  });
});

describe('POST /api/admin/backup/restore/confirm', () => {
  it('swaps the live database and rebinds deps.db/deps.auth', async () => {
    const harness = await makeTestHarness();
    try {
      const inspect = await uploadBackup(harness.app, harness.adminCookie, makeValidBackupBytes(harness.tempDir));
      const { restoreToken } = (await inspect.json()) as { restoreToken: string };
      const oldDb = harness.deps.db;
      const oldAuth = harness.deps.auth;

      const confirm = await harness.app.request('/api/admin/backup/restore/confirm', {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: harness.adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ restoreToken, confirm: true }),
      });
      expect(confirm.status).toBe(200);
      const body = (await confirm.json()) as { restored: boolean; safetyBackupName: string };
      expect(body.restored).toBe(true);
      expect(body.safetyBackupName).toContain('pre-restore');

      // deps now point at the restored database; the old handle was closed.
      let oldThrew = false;
      try { oldDb.prepare('SELECT 1').get(); } catch { oldThrew = true; }
      const restored = harness.deps.db
        .prepare('SELECT username FROM users WHERE id = ?')
        .get('restored-admin') as { username: string };
      // Use boolean assertions: expect().toBe() inspects DatabaseSync handles,
      // and inspecting a closed handle throws `database is not open`.
      expect(harness.deps.db !== oldDb).toBe(true);
      expect(harness.deps.auth !== oldAuth).toBe(true);
      expect(harness.restoredEvents.length).toBe(1);
      expect(harness.fatalRestoreCount()).toBe(0);
      expect(harness.restoredEvents[0]?.db === harness.deps.db).toBe(true);
      expect(harness.restoredEvents[0]?.auth === harness.deps.auth).toBe(true);
      expect(harness.deps.auth.pruneExpiredSessions()).toBe(0);
      expect(oldThrew).toBe(true);
      expect(restored).toEqual({ username: 'restored' });

      // Token is single-use, and the pre-restore session no longer exists in
      // the restored database, so the old cookie is rejected with 401.
      const again = await harness.app.request('/api/admin/backup/restore/confirm', {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: harness.adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ restoreToken, confirm: true }),
      });
      expect(again.status).toBe(401);
    } finally {
      cleanup(harness);
    }
  });

  it('rebinds deps.db/deps.auth and notifies onDatabaseRestored when rollback recovers', async () => {
    const harness = await makeTestHarness();
    try {
      const inspect = await uploadBackup(harness.app, harness.adminCookie, makeValidBackupBytes(harness.tempDir));
      const { restoreToken } = (await inspect.json()) as { restoreToken: string };
      const oldDb = harness.deps.db;
      const oldAuth = harness.deps.auth;

      // Replace the verified temp file with a directory so renameSync fails
      // after closeDatabase(currentDb), forcing rollback recovery via HTTP.
      const pendingName = fs
        .readdirSync(harness.tempDir)
        .find((name) => name.startsWith('.hivedocket-restore-'));
      expect(pendingName).toBeDefined();
      const pendingPath = path.join(harness.tempDir, pendingName!);
      fs.unlinkSync(pendingPath);
      fs.mkdirSync(pendingPath);

      const confirm = await harness.app.request('/api/admin/backup/restore/confirm', {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: harness.adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ restoreToken, confirm: true }),
      });
      expect(confirm.status).toBe(500);
      const body = (await confirm.json()) as { error: string; message: string };
      expect(body.error).toBe('RESTORE_FAILED');
      expect(body.message).toContain('previous database was restored');

      let oldThrew = false;
      try { oldDb.prepare('SELECT 1').get(); } catch { oldThrew = true; }
      expect(oldThrew).toBe(true);
      expect(harness.deps.db !== oldDb).toBe(true);
      expect(harness.deps.auth !== oldAuth).toBe(true);
      expect(harness.restoredEvents.length).toBe(1);
      expect(harness.fatalRestoreCount()).toBe(0);
      expect(harness.restoredEvents[0]?.db === harness.deps.db).toBe(true);
      expect(harness.restoredEvents[0]?.auth === harness.deps.auth).toBe(true);
      expect(harness.deps.auth.pruneExpiredSessions()).toBe(0);

      // Original admin row is intact on the rebound handle.
      const adminRow = harness.deps.db
        .prepare('SELECT username FROM users WHERE username = ?')
        .get('admin1') as { username: string } | undefined;
      expect(adminRow).toEqual({ username: 'admin1' });
    } finally {
      cleanup(harness);
    }
  });

  it('calls onFatalRestoreFailure once when both swap and rollback fail', async () => {
    const harness = await makeTestHarness();
    const realRenameSync = fs.renameSync;
    try {
      const inspect = await uploadBackup(harness.app, harness.adminCookie, makeValidBackupBytes(harness.tempDir));
      const { restoreToken } = (await inspect.json()) as { restoreToken: string };
      const livePath = harness.deps.config.dbPath;

      vi.spyOn(fs, 'renameSync').mockImplementation((src, dest) => {
        if (String(dest) === livePath) {
          throw new Error('simulated rename failure');
        }
        return realRenameSync(src, dest);
      });

      const confirm = await harness.app.request('/api/admin/backup/restore/confirm', {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: harness.adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ restoreToken, confirm: true }),
      });
      expect(confirm.status).toBe(500);
      const body = (await confirm.json()) as { error: string; message: string };
      expect(body.error).toBe('RESTORE_FAILED');
      expect(body.message).toContain('automatic rollback failed');
      expect(harness.fatalRestoreCount()).toBe(1);
      expect(harness.restoredEvents.length).toBe(0);
    } finally {
      vi.restoreAllMocks();
      cleanup(harness);
    }
  });

  it('rejects confirm without explicit confirmation and unknown tokens', async () => {
    const harness = await makeTestHarness();
    try {
      const noConfirm = await harness.app.request('/api/admin/backup/restore/confirm', {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: harness.adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ restoreToken: 'unknown-token' }),
      });
      expect(noConfirm.status).toBe(400);

      const unknown = await harness.app.request('/api/admin/backup/restore/confirm', {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: harness.adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ restoreToken: 'unknown-token', confirm: true }),
      });
      expect(unknown.status).toBe(400);
    } finally {
      cleanup(harness);
    }
  });
});
