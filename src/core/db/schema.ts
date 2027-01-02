import type { DatabaseSync } from 'node:sqlite';

interface Migration {
  readonly version: number;
  readonly up: (db: DatabaseSync) => void;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          username TEXT NOT NULL UNIQUE COLLATE NOCASE,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK(role IN ('admin', 'member')),
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS invites (
          id TEXT PRIMARY KEY,
          token_hash TEXT NOT NULL UNIQUE,
          created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at TEXT NOT NULL,
          used_by TEXT REFERENCES users(id) ON DELETE SET NULL,
          used_at TEXT,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sessions (
          id_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS shifts (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          shift_date TEXT NOT NULL,
          platform TEXT NOT NULL,
          start_odometer REAL NOT NULL CHECK(start_odometer >= 0),
          end_odometer REAL NOT NULL CHECK(end_odometer > start_odometer),
          gross_cents INTEGER NOT NULL CHECK(gross_cents >= 0),
          tips_cents INTEGER NOT NULL DEFAULT 0 CHECK(tips_cents >= 0),
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS expenses (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expense_date TEXT NOT NULL,
          category TEXT NOT NULL,
          amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_shifts_user_date
          ON shifts(user_id, shift_date DESC, created_at DESC);

        CREATE INDEX IF NOT EXISTS idx_expenses_user_date
          ON expenses(user_id, expense_date DESC, created_at DESC);

        CREATE INDEX IF NOT EXISTS idx_sessions_user
          ON sessions(user_id);

        CREATE INDEX IF NOT EXISTS idx_sessions_expires
          ON sessions(expires_at);
      `);
    },
  },
  {
    version: 2,
    up: (db) => {
      db.exec(`
        ALTER TABLE shifts ADD COLUMN started_at TEXT;
        ALTER TABLE shifts ADD COLUMN ended_at TEXT;
        ALTER TABLE shifts ADD COLUMN duration_minutes INTEGER CHECK(duration_minutes IS NULL OR duration_minutes >= 0);

        CREATE TABLE IF NOT EXISTS active_shifts (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
          start_odometer REAL NOT NULL CHECK(start_odometer >= 0),
          started_at TEXT NOT NULL,
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 3,
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS receipts (
          id TEXT PRIMARY KEY,
          expense_id TEXT NOT NULL UNIQUE REFERENCES expenses(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          mime_type TEXT NOT NULL CHECK(mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
          size_bytes INTEGER NOT NULL CHECK(size_bytes > 0),
          storage_key TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_receipts_user
          ON receipts(user_id);
      `);
    },
  },
  {
    version: 4,
    up: (db) => {
      db.exec(`
        ALTER TABLE expenses ADD COLUMN store TEXT NOT NULL DEFAULT '';
        ALTER TABLE expenses ADD COLUMN location TEXT NOT NULL DEFAULT '';
        ALTER TABLE expenses ADD COLUMN odometer REAL CHECK(odometer IS NULL OR odometer >= 0);
        ALTER TABLE expenses ADD COLUMN fuel_gallons REAL CHECK(fuel_gallons IS NULL OR fuel_gallons > 0);
      `);
    },
  },
  {
    version: 5,
    up: (db) => {
      db.exec(`
        ALTER TABLE expenses ADD COLUMN is_full_tank INTEGER CHECK(is_full_tank IS NULL OR is_full_tank IN (0, 1));
        UPDATE expenses SET is_full_tank = 1 WHERE category = 'fuel' AND is_full_tank IS NULL;
      `);
    },
  },
  {
    version: 6,
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS user_preferences (
          user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          goal_enabled INTEGER NOT NULL DEFAULT 0 CHECK(goal_enabled IN (0, 1)),
          daily_goal_cents INTEGER CHECK(daily_goal_cents IS NULL OR daily_goal_cents >= 0),
          weekly_goal_cents INTEGER CHECK(weekly_goal_cents IS NULL OR weekly_goal_cents >= 0),
          goal_basis TEXT NOT NULL DEFAULT 'income' CHECK(goal_basis IN ('income', 'net')),
          updated_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 7,
    up: (db) => {
      db.exec(`
        CREATE TABLE active_shifts_v7 (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
          start_odometer REAL CHECK(start_odometer IS NULL OR start_odometer >= 0),
          started_at TEXT NOT NULL,
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        INSERT INTO active_shifts_v7 (
          id, user_id, start_odometer, started_at, notes, created_at, updated_at
        )
        SELECT id, user_id, start_odometer, started_at, notes, created_at, updated_at
        FROM active_shifts;

        DROP TABLE active_shifts;
        ALTER TABLE active_shifts_v7 RENAME TO active_shifts;
      `);
    },
  },
  {
    version: 8,
    up: (db) => {
      db.exec(`
        ALTER TABLE shifts ADD COLUMN stops_count INTEGER CHECK(stops_count IS NULL OR stops_count >= 0);

        ALTER TABLE user_preferences ADD COLUMN week_start_day TEXT NOT NULL DEFAULT 'mon'
          CHECK(week_start_day IN ('mon', 'sun'));

        CREATE TABLE IF NOT EXISTS shift_splits (
          id TEXT PRIMARY KEY,
          shift_id TEXT NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          platform TEXT NOT NULL,
          gross_cents INTEGER NOT NULL CHECK(gross_cents >= 0),
          tips_cents INTEGER NOT NULL DEFAULT 0 CHECK(tips_cents >= 0),
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_shift_splits_shift
          ON shift_splits(shift_id, sort_order ASC);

        CREATE INDEX IF NOT EXISTS idx_shift_splits_user_platform
          ON shift_splits(user_id, platform COLLATE NOCASE);
      `);
    },
  },
  {
    version: 9,
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS vehicles (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0, 1)),
          archived_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_vehicles_user
          ON vehicles(user_id, archived_at, is_default DESC, created_at ASC);

        ALTER TABLE shifts ADD COLUMN vehicle_id TEXT REFERENCES vehicles(id) ON DELETE SET NULL;
        ALTER TABLE active_shifts ADD COLUMN vehicle_id TEXT REFERENCES vehicles(id) ON DELETE SET NULL;
        ALTER TABLE expenses ADD COLUMN vehicle_id TEXT REFERENCES vehicles(id) ON DELETE SET NULL;

        CREATE INDEX IF NOT EXISTS idx_shifts_user_vehicle
          ON shifts(user_id, vehicle_id);

        CREATE INDEX IF NOT EXISTS idx_expenses_user_vehicle
          ON expenses(user_id, vehicle_id);
      `);
    },
  },
  {
    version: 10,
    up: (db) => {
      db.exec(`
        ALTER TABLE active_shifts
          ADD COLUMN stops_count INTEGER CHECK(stops_count IS NULL OR stops_count >= 0);
      `);
    },
  },
  {
    version: 11,
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS gig_platforms (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          sort_order INTEGER NOT NULL DEFAULT 0,
          archived_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE UNIQUE INDEX IF NOT EXISTS idx_gig_platforms_user_name
          ON gig_platforms(user_id, LOWER(name));

        CREATE INDEX IF NOT EXISTS idx_gig_platforms_user_order
          ON gig_platforms(user_id, archived_at, sort_order ASC, created_at ASC);

        CREATE TABLE IF NOT EXISTS maintenance_events (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          vehicle_id TEXT REFERENCES vehicles(id) ON DELETE SET NULL,
          name TEXT NOT NULL,
          odometer_interval REAL CHECK(odometer_interval IS NULL OR odometer_interval > 0),
          month_interval INTEGER CHECK(month_interval IS NULL OR month_interval > 0),
          last_service_odometer REAL CHECK(last_service_odometer IS NULL OR last_service_odometer >= 0),
          last_service_date TEXT,
          notes TEXT NOT NULL DEFAULT '',
          archived_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_maintenance_events_user
          ON maintenance_events(user_id, archived_at, vehicle_id, created_at ASC);
      `);
    },
  },
  {
    version: 12,
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS import_presets (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          entity_type TEXT NOT NULL CHECK(entity_type IN ('shift', 'expense')),
          column_mapping TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_import_presets_user_entity
          ON import_presets(user_id, entity_type);

        CREATE TRIGGER IF NOT EXISTS trg_import_presets_updated
          AFTER UPDATE ON import_presets
          WHEN NEW.updated_at = OLD.updated_at
          BEGIN
            UPDATE import_presets
            SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            WHERE id = NEW.id;
          END;
      `);
    },
  },
  {
    version: 13,
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS import_batches (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          entity_type TEXT NOT NULL CHECK(entity_type IN ('shift', 'expense')),
          file_name TEXT,
          imported_count INTEGER NOT NULL CHECK(imported_count >= 0),
          duplicate_count INTEGER NOT NULL CHECK(duplicate_count >= 0),
          error_count INTEGER NOT NULL CHECK(error_count >= 0),
          column_mapping TEXT NOT NULL,
          created_row_ids TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_import_batches_user_created
          ON import_batches(user_id, created_at DESC);
      `);
    },
  },
];

/**
 * Applies any pending forward-only SQLite migrations and returns the resulting schema version.
 */
export function runMigrations(db: DatabaseSync): number {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const row = db
    .prepare('SELECT COALESCE(MAX(version), 0) AS current_version FROM schema_migrations')
    .get() as { current_version: number } | undefined;

  let currentVersion = row?.current_version ?? 0;

  for (const migration of MIGRATIONS) {
    if (migration.version <= currentVersion) {
      continue;
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      migration.up(db);
      db.prepare(
        'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)',
      ).run(migration.version, new Date().toISOString());
      db.exec('COMMIT');
      currentVersion = migration.version;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  return currentVersion;
}
