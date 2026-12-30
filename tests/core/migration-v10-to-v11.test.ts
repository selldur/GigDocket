import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_GIG_PLATFORMS,
  listMaintenanceEvents,
  listPlatforms,
  openDatabase,
} from '../../src/core/index.js';

describe('SQLite v10 to v11 forward migration', () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-mig11-'));
    dbPath = path.join(tmpDir, 'legacy.db');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('upgrades a populated v10 database to v11 without losing existing data', () => {
    // Seed a v10 schema database directly
    const legacy = new DatabaseSync(dbPath);
    legacy.exec('PRAGMA foreign_keys = ON;');
    legacy.exec(`
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
      INSERT INTO schema_migrations (version, applied_at) VALUES (10, '2026-12-30T00:00:00.000Z');
      CREATE TABLE users (
        id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL, role TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE vehicles (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL, is_default INTEGER NOT NULL DEFAULT 0, archived_at TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE shifts (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        shift_date TEXT NOT NULL, platform TEXT NOT NULL,
        start_odometer REAL NOT NULL, end_odometer REAL NOT NULL,
        gross_cents INTEGER NOT NULL, tips_cents INTEGER NOT NULL DEFAULT 0,
        stops_count INTEGER, vehicle_id TEXT, notes TEXT NOT NULL DEFAULT '',
        started_at TEXT, ended_at TEXT, duration_minutes INTEGER,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      INSERT INTO users VALUES ('u1', 'driver', 'hash', 'admin', '2026-12-01T00:00:00.000Z');
      INSERT INTO shifts VALUES (
        's1', 'u1', '2026-12-10', 'Roadie', 1000, 1080, 11000, 2000,
        5, NULL, 'legacy note', NULL, NULL, NULL,
        '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'
      );
    `);
    legacy.close();

    const { db } = openDatabase(dbPath);
    try {
      const verRow = db
        .prepare('SELECT MAX(version) AS version FROM schema_migrations')
        .get() as { version: number };
      expect(verRow.version).toBe(11);

      const shift = db
        .prepare('SELECT platform, gross_cents FROM shifts WHERE id = ?')
        .get('s1') as { platform: string; gross_cents: number };
      expect(shift).toEqual({ platform: 'Roadie', gross_cents: 11000 });

      const platforms = listPlatforms(db, 'u1');
      expect(platforms.map((p) => p.name)).toEqual([...DEFAULT_GIG_PLATFORMS]);
      expect(listMaintenanceEvents(db, 'u1')).toEqual([]);
    } finally {
      db.close();
    }
  });
});
