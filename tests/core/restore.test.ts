import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { openDatabase, closeDatabase } from '../../src/core/index.js';
import { createDatabaseSnapshot } from '../../src/core/db/backup.js';
import {
  CURRENT_SCHEMA_VERSION,
  RestoreError,
  RestoreTokenStore,
  inspectBackupFile,
  swapDatabaseFromVerifiedBackup,
} from '../../src/core/db/restore.js';

function insertUser(db: DatabaseSync, id: string, username: string): void {
  db.prepare(
    `INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, 'admin', ?)`,
  ).run(id, username, 'hash', '2026-12-01T00:00:00.000Z');
}

function makeBackupFile(tmpDir: string, name: string): string {
  const sourcePath = path.join(tmpDir, name);
  const { db } = openDatabase(sourcePath);
  try {
    insertUser(db, 'backup-user', 'restored');
    db.prepare(
      `INSERT INTO shifts (id, user_id, shift_date, platform, start_odometer, end_odometer, gross_cents, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('bs1', 'backup-user', '2026-12-10', 'Uber', 1000, 1080, 11000, '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z');
    const snapshot = createDatabaseSnapshot(db, sourcePath);
    try {
      const dest = path.join(tmpDir, `${name}.upload`);
      fs.writeFileSync(dest, snapshot.bytes);
      return dest;
    } finally {
      snapshot.cleanup();
    }
  } finally {
    closeDatabase(db);
  }
}

describe('inspectBackupFile', () => {
  it('verifies a valid backup and returns its summary', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-restore-inspect-'));
    try {
      const upload = makeBackupFile(tmpDir, 'source.db');
      const bytes = fs.readFileSync(upload);
      const { tempFilePath, summary } = inspectBackupFile(path.join(tmpDir, 'live.db'), bytes);
      try {
        expect(summary.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
        expect(summary.userCount).toBe(1);
        expect(summary.shiftCount).toBe(1);
        expect(summary.expenseCount).toBe(0);
        expect(summary.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(fs.existsSync(tempFilePath)).toBe(true);
      } finally {
        fs.unlinkSync(tempFilePath);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects non-SQLite, empty, and in-memory inputs', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-restore-reject-'));
    try {
      const livePath = path.join(tmpDir, 'live.db');
      expect(() => inspectBackupFile(livePath, new Uint8Array(0))).toThrow(RestoreError);
      expect(() => inspectBackupFile(livePath, Buffer.from('not a database at all, really'))).toThrow(RestoreError);
      expect(() => inspectBackupFile(':memory:', Buffer.from('SQLite format 3\0rest'))).toThrow(RestoreError);
      const leftovers = fs.readdirSync(tmpDir).filter((n) => n.startsWith('.hivedocket-restore-'));
      expect(leftovers).toEqual([]);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects a backup from a newer schema version', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-restore-newer-'));
    try {
      const futurePath = path.join(tmpDir, 'future.db');
      const future = new DatabaseSync(futurePath);
      future.exec(`
        CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
        INSERT INTO schema_migrations VALUES (99, '2027-01-01T00:00:00.000Z');
        CREATE TABLE users (id TEXT PRIMARY KEY);
        CREATE TABLE shifts (id TEXT PRIMARY KEY);
        CREATE TABLE expenses (id TEXT PRIMARY KEY);
        CREATE TABLE sessions (id_hash TEXT PRIMARY KEY);
      `);
      future.close();
      const bytes = fs.readFileSync(futurePath);
      expect(() => inspectBackupFile(path.join(tmpDir, 'live.db'), bytes)).toThrow(/not supported/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects a database missing required tables', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-restore-tables-'));
    try {
      const barePath = path.join(tmpDir, 'bare.db');
      const bare = new DatabaseSync(barePath);
      bare.exec(`
        CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
        INSERT INTO schema_migrations VALUES (1, '2027-01-01T00:00:00.000Z');
        CREATE TABLE users (id TEXT PRIMARY KEY);
      `);
      bare.close();
      const bytes = fs.readFileSync(barePath);
      expect(() => inspectBackupFile(path.join(tmpDir, 'live.db'), bytes)).toThrow(/missing required table/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('swapDatabaseFromVerifiedBackup', () => {
  it('swaps the live database, writes a safety backup, and reopens the restored data', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-restore-swap-'));
    const livePath = path.join(tmpDir, 'gigdocket.db');
    const { db: liveDb } = openDatabase(livePath);
    try {
      insertUser(liveDb, 'live-user', 'live');
      const upload = makeBackupFile(tmpDir, 'source.db');
      const { tempFilePath } = inspectBackupFile(livePath, fs.readFileSync(upload));

      const result = swapDatabaseFromVerifiedBackup(liveDb, livePath, tempFilePath);
      try {
        expect(result.restoredSchemaVersion).toBe(CURRENT_SCHEMA_VERSION);
        expect(result.previousSchemaVersion).toBe(CURRENT_SCHEMA_VERSION);
        expect(fs.existsSync(result.safetyBackupPath)).toBe(true);
        expect(fs.existsSync(livePath)).toBe(true);
        expect(result.safetyBackupName).toMatch(/^gigdocket\.db\.pre-restore-.*\.db$/);
        const restoredUser = result.db
          .prepare('SELECT username FROM users WHERE id = ?')
          .get('backup-user') as { username: string };
        expect(restoredUser).toEqual({ username: 'restored' });
        const liveGone = result.db
          .prepare('SELECT COUNT(*) AS n FROM users WHERE id = ?')
          .get('live-user') as { n: number };
        expect(liveGone).toEqual({ n: 0 });
      } finally {
        closeDatabase(result.db);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rolls back to the safety backup when the restored file cannot be opened', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-restore-rollback-'));
    const livePath = path.join(tmpDir, 'gigdocket.db');
    const { db: liveDb } = openDatabase(livePath);
    try {
      insertUser(liveDb, 'live-user', 'live');
      // A directory as the "verified" source makes the atomic rename fail after
      // the live handle is closed, exercising the safety-snapshot rollback.
      const garbagePath = path.join(tmpDir, 'garbage-dir');
      fs.mkdirSync(garbagePath);

      let caught: unknown;
      try {
        swapDatabaseFromVerifiedBackup(liveDb, livePath, garbagePath);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(RestoreError);
      const restoreErr = caught as RestoreError;
      expect(restoreErr.recoveredDb).toBeDefined();
      try {
        const user = restoreErr.recoveredDb!
          .prepare('SELECT username FROM users WHERE id = ?')
          .get('live-user') as { username: string } | undefined;
        expect(user).toEqual({ username: 'live' });
      } finally {
        if (restoreErr.recoveredDb) {
          closeDatabase(restoreErr.recoveredDb);
        }
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('marks rollbackFailed when both swap and automatic rollback fail', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-restore-double-fail-'));
    const livePath = path.join(tmpDir, 'gigdocket.db');
    const { db: liveDb } = openDatabase(livePath);
    const realRenameSync = fs.renameSync;
    try {
      insertUser(liveDb, 'live-user', 'live');
      const upload = makeBackupFile(tmpDir, 'source.db');
      const { tempFilePath } = inspectBackupFile(livePath, fs.readFileSync(upload));

      vi.spyOn(fs, 'renameSync').mockImplementation((src, dest) => {
        if (String(dest) === livePath) {
          throw new Error('simulated rename failure');
        }
        return realRenameSync(src, dest);
      });

      let caught: unknown;
      try {
        swapDatabaseFromVerifiedBackup(liveDb, livePath, tempFilePath);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(RestoreError);
      const restoreErr = caught as RestoreError;
      expect(restoreErr.status).toBe(500);
      expect(restoreErr.recoveredDb).toBeUndefined();
      expect(restoreErr.rollbackFailed).toBe(true);
      expect(restoreErr.message).toContain('automatic rollback failed');

      const safetyFiles = fs
        .readdirSync(tmpDir)
        .filter((name) => name.startsWith('gigdocket.db.pre-restore-'));
      expect(safetyFiles.length).toBe(1);
    } finally {
      vi.restoreAllMocks();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects a missing verified file without touching the live database', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-restore-missing-'));
    const livePath = path.join(tmpDir, 'gigdocket.db');
    const { db: liveDb } = openDatabase(livePath);
    try {
      insertUser(liveDb, 'live-user', 'live');
      let caught: unknown;
      try {
        swapDatabaseFromVerifiedBackup(liveDb, livePath, path.join(tmpDir, 'nope.db'));
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(RestoreError);
      expect((caught as RestoreError).rollbackFailed).toBe(false);
      const user = liveDb
        .prepare('SELECT username FROM users WHERE id = ?')
        .get('live-user') as { username: string };
      expect(user).toEqual({ username: 'live' });
    } finally {
      closeDatabase(liveDb);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('RestoreTokenStore', () => {
  it('binds tokens to an admin, expires them, and deletes temp files on cancel', () => {
    let nowMs = 1_000_000;
    const store = new RestoreTokenStore(() => nowMs);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-restore-token-'));
    try {
      const tempFilePath = path.join(tmpDir, 'pending.db');
      fs.writeFileSync(tempFilePath, 'x');
      const summary = {
        schemaVersion: 13, sizeBytes: 1, sha256: 'abc', userCount: 0, shiftCount: 0, expenseCount: 0,
      };
      const pending = store.create('admin-1', tempFilePath, summary);
      expect(store.get(pending.token)?.adminUserId).toBe('admin-1');

      // Wrong admin cannot cancel it.
      expect(store.cancel(pending.token, 'admin-2')).toBe(false);
      expect(fs.existsSync(tempFilePath)).toBe(true);

      // Expiry prunes and deletes the temp file.
      nowMs += 6 * 60 * 1000;
      expect(store.get(pending.token)).toBeNull();
      expect(fs.existsSync(tempFilePath)).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
