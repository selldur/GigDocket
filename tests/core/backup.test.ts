import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  createDatabaseSnapshot,
  createDatabaseSnapshotFile,
} from '../../src/core/db/backup.js';
import { closeDatabase, openDatabase } from '../../src/core/db/client.js';

describe('createDatabaseSnapshot', () => {
  it('creates an integrity-verified snapshot of a WAL-mode database and cleans it up', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-backup-'));
    const dbPath = path.join(tempDir, 'gigdocket.db');
    const { db } = openDatabase(dbPath);
    try {
      const modeRow = db.prepare('PRAGMA journal_mode;').get() as
        | { journal_mode?: string }
        | undefined;
      expect(modeRow?.journal_mode?.toLowerCase()).toBe('wal');

      db.prepare(
        `INSERT INTO users (id, username, role, password_hash, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run('user-1', 'driver1', 'admin', 'hash-1', '2026-12-29T00:00:00.000Z');

      const snapshot = createDatabaseSnapshot(db, dbPath);
      expect(path.dirname(snapshot.filePath)).toBe(tempDir);
      expect(path.basename(snapshot.filePath)).toMatch(
        /^\.hivedocket-backup-[0-9a-f-]+\.db$/,
      );
      expect(fs.existsSync(snapshot.filePath)).toBe(true);
      expect(snapshot.sha256).toMatch(/^[0-9a-f]{64}$/);

      const rawBytes = fs.readFileSync(snapshot.filePath);
      const actualSha256 = crypto
        .createHash('sha256')
        .update(rawBytes)
        .digest('hex');
      expect(snapshot.sizeBytes).toBe(rawBytes.byteLength);
      expect(snapshot.sha256).toBe(actualSha256);

      const readDb = new DatabaseSync(snapshot.filePath, { readOnly: true });
      try {
        const check = readDb.prepare('PRAGMA quick_check;').get() as
          | Record<string, unknown>
          | undefined;
        expect(check ? Object.values(check)[0] : undefined).toBe('ok');

        const user = readDb
          .prepare('SELECT id, username, role FROM users WHERE id = ?')
          .get('user-1') as
          | { id: string; username: string; role: string }
          | undefined;
        expect(user).toEqual({
          id: 'user-1',
          username: 'driver1',
          role: 'admin',
        });
      } finally {
        readDb.close();
      }

      snapshot.cleanup();
      expect(fs.existsSync(snapshot.filePath)).toBe(false);
      // Cleanup is idempotent once temp files are gone.
      expect(() => snapshot.cleanup()).not.toThrow();
    } finally {
      closeDatabase(db);
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('supports :memory: databases via the OS temp directory', () => {
    const { db } = openDatabase(':memory:');
    try {
      const snapshot = createDatabaseSnapshot(db, ':memory:');
      try {
        expect(path.dirname(snapshot.filePath)).toBe(path.resolve(os.tmpdir()));
        expect(snapshot.sizeBytes).toBeGreaterThan(0);
        expect(snapshot.sha256).toMatch(/^[0-9a-f]{64}$/);
      } finally {
        snapshot.cleanup();
      }
      expect(fs.existsSync(snapshot.filePath)).toBe(false);
    } finally {
      closeDatabase(db);
    }
  });
});

describe('createDatabaseSnapshotFile', () => {
  it('creates an integrity-verified WAL-mode snapshot file without buffering bytes', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-backup-file-'));
    const dbPath = path.join(tempDir, 'gigdocket.db');
    const { db } = openDatabase(dbPath);
    try {
      db.prepare(
        `INSERT INTO users (id, username, role, password_hash, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run('user-file-1', 'driver_file', 'admin', 'hash-f1', '2026-12-29T00:00:00.000Z');

      const snapshot = createDatabaseSnapshotFile(db, dbPath);
      expect(path.dirname(snapshot.filePath)).toBe(tempDir);
      expect(path.basename(snapshot.filePath)).toMatch(
        /^\.hivedocket-backup-[0-9a-f-]+\.db$/,
      );
      expect('bytes' in snapshot).toBe(false);
      expect('sha256' in snapshot).toBe(false);
      expect(snapshot.sizeBytes).toBe(fs.statSync(snapshot.filePath).size);
      expect(snapshot.sizeBytes).toBeGreaterThan(0);

      const readDb = new DatabaseSync(snapshot.filePath, { readOnly: true });
      try {
        const check = readDb.prepare('PRAGMA quick_check;').get() as
          | Record<string, unknown>
          | undefined;
        expect(check ? Object.values(check)[0] : undefined).toBe('ok');

        const user = readDb
          .prepare('SELECT id, username FROM users WHERE id = ?')
          .get('user-file-1') as { id: string; username: string } | undefined;
        expect(user).toEqual({ id: 'user-file-1', username: 'driver_file' });
      } finally {
        readDb.close();
      }

      snapshot.cleanup();
      expect(fs.existsSync(snapshot.filePath)).toBe(false);
      expect(() => snapshot.cleanup()).not.toThrow();
    } finally {
      closeDatabase(db);
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('supports :memory: databases via the OS temp directory', () => {
    const { db } = openDatabase(':memory:');
    try {
      const snapshot = createDatabaseSnapshotFile(db, ':memory:');
      try {
        expect(path.dirname(snapshot.filePath)).toBe(path.resolve(os.tmpdir()));
        expect(snapshot.sizeBytes).toBeGreaterThan(0);
        expect('bytes' in snapshot).toBe(false);
      } finally {
        snapshot.cleanup();
      }
      expect(fs.existsSync(snapshot.filePath)).toBe(false);
    } finally {
      closeDatabase(db);
    }
  });
});
