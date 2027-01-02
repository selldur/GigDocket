import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/core/index.js';
import { listImportBatches } from '../../src/core/import/batches.js';

describe('SQLite v12 to v13 forward migration', () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-mig13-'));
    dbPath = path.join(tmpDir, 'legacy.db');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('adds import_batches and reaches version 13 without losing data', () => {
    const legacy = new DatabaseSync(dbPath);
    legacy.exec('PRAGMA foreign_keys = ON;');
    legacy.exec(`
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
      INSERT INTO schema_migrations (version, applied_at) VALUES (12, '2027-01-01T00:00:00.000Z');
      CREATE TABLE users (
        id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL, role TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE import_presets (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL, entity_type TEXT NOT NULL CHECK(entity_type IN ('shift', 'expense')),
        column_mapping TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      INSERT INTO users VALUES ('u1', 'driver', 'hash', 'admin', '2026-12-01T00:00:00.000Z');
      INSERT INTO import_presets VALUES (
        'p1', 'u1', 'Uber', 'shift', '{"date":"Date"}',
        '2026-12-31T00:00:00.000Z', '2026-12-31T00:00:00.000Z'
      );
    `);
    legacy.close();

    const { db } = openDatabase(dbPath);
    try {
      const verRow = db
        .prepare('SELECT MAX(version) AS version FROM schema_migrations')
        .get() as { version: number };
      expect(verRow.version).toBe(13);

      const preset = db
        .prepare('SELECT name FROM import_presets WHERE id = ?')
        .get('p1') as { name: string };
      expect(preset).toEqual({ name: 'Uber' });

      const cols = db.prepare('PRAGMA table_info(import_batches)').all() as Array<{ name: string }>;
      expect(cols.map((c) => c.name)).toContain('created_row_ids');
      expect(listImportBatches(db, 'u1')).toEqual([]);
    } finally {
      db.close();
    }
  });
});
