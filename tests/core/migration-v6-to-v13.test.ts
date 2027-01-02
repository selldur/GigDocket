import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import {
  getActiveShift,
  startActiveShift,
  updateActiveShiftStartOdometer,
} from '../../src/core/db/activeShiftsRepo.js';
import { closeDatabase, openDatabase, withTransaction } from '../../src/core/db/client.js';
import { createExpense, listExpenses } from '../../src/core/db/expensesRepo.js';
import { getUserPreferences } from '../../src/core/db/preferencesQueries.js';
import { createShift, listShifts } from '../../src/core/db/shiftsRepo.js';
import { createVehicle, listVehicles } from '../../src/core/db/vehiclesRepo.js';
import { collectDbDiagnosticsHealth } from '../../src/core/diagnostics/health.js';
import { computeFuelEconomy } from '../../src/core/fuel.js';
import {
  listImportBatches,
  recordImportBatch,
  undoImportBatch,
} from '../../src/core/import/batches.js';
import {
  deleteImportPreset,
  listImportPresets,
  saveImportPreset,
} from '../../src/core/import/presets.js';

/** Exact DDL snapshot matching git tag v0.1.0 (schema versions 1..6). */
const V6_DDL = `
  CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin', 'member')), created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS invites (
    id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE,
    created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL, used_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    used_at TEXT, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL, expires_at TEXT NOT NULL, last_seen_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS shifts (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    shift_date TEXT NOT NULL, platform TEXT NOT NULL,
    start_odometer REAL NOT NULL CHECK(start_odometer >= 0),
    end_odometer REAL NOT NULL CHECK(end_odometer > start_odometer),
    gross_cents INTEGER NOT NULL CHECK(gross_cents >= 0),
    tips_cents INTEGER NOT NULL DEFAULT 0 CHECK(tips_cents >= 0),
    notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    started_at TEXT, ended_at TEXT,
    duration_minutes INTEGER CHECK(duration_minutes IS NULL OR duration_minutes >= 0)
  );
  CREATE TABLE IF NOT EXISTS expenses (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expense_date TEXT NOT NULL, category TEXT NOT NULL,
    amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
    notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    store TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '',
    odometer REAL CHECK(odometer IS NULL OR odometer >= 0),
    fuel_gallons REAL CHECK(fuel_gallons IS NULL OR fuel_gallons > 0),
    is_full_tank INTEGER CHECK(is_full_tank IS NULL OR is_full_tank IN (0, 1))
  );
  CREATE INDEX IF NOT EXISTS idx_shifts_user_date ON shifts(user_id, shift_date DESC, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_expenses_user_date ON expenses(user_id, expense_date DESC, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
  CREATE TABLE IF NOT EXISTS active_shifts (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    start_odometer REAL NOT NULL CHECK(start_odometer >= 0),
    started_at TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS receipts (
    id TEXT PRIMARY KEY, expense_id TEXT NOT NULL UNIQUE REFERENCES expenses(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mime_type TEXT NOT NULL CHECK(mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
    size_bytes INTEGER NOT NULL CHECK(size_bytes > 0),
    storage_key TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_receipts_user ON receipts(user_id);
  CREATE TABLE IF NOT EXISTS user_preferences (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    goal_enabled INTEGER NOT NULL DEFAULT 0 CHECK(goal_enabled IN (0, 1)),
    daily_goal_cents INTEGER CHECK(daily_goal_cents IS NULL OR daily_goal_cents >= 0),
    weekly_goal_cents INTEGER CHECK(weekly_goal_cents IS NULL OR weekly_goal_cents >= 0),
    goal_basis TEXT NOT NULL DEFAULT 'income' CHECK(goal_basis IN ('income', 'net')),
    updated_at TEXT NOT NULL
  );
`;

interface LegacySnapshot {
  readonly users: number;
  readonly invites: number;
  readonly sessions: number;
  readonly shifts: number;
  readonly shiftsGrossCents: number;
  readonly shiftsTipsCents: number;
  readonly shiftsMiles: number;
  readonly expenses: number;
  readonly expensesAmountCents: number;
  readonly receipts: number;
  readonly activeShifts: number;
  readonly userPreferences: number;
}

const ADMIN_ID = 'user-admin-1';
const MEMBER_ID = 'user-member-1';
const TS = '2026-01-12T18:00:00.000Z';

function readCount(db: DatabaseSync, table: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as
    | { cnt: number }
    | undefined;
  return row?.cnt ?? -1;
}

function captureSnapshot(db: DatabaseSync): LegacySnapshot {
  const shiftSums = db
    .prepare(
      `SELECT COALESCE(SUM(gross_cents), 0) AS gross, COALESCE(SUM(tips_cents), 0) AS tips,
              COALESCE(SUM(end_odometer - start_odometer), 0) AS miles FROM shifts`,
    )
    .get() as { gross: number; tips: number; miles: number };
  const expenseSums = db
    .prepare('SELECT COALESCE(SUM(amount_cents), 0) AS total FROM expenses')
    .get() as { total: number };

  return {
    users: readCount(db, 'users'),
    invites: readCount(db, 'invites'),
    sessions: readCount(db, 'sessions'),
    shifts: readCount(db, 'shifts'),
    shiftsGrossCents: shiftSums.gross,
    shiftsTipsCents: shiftSums.tips,
    shiftsMiles: shiftSums.miles,
    expenses: readCount(db, 'expenses'),
    expensesAmountCents: expenseSums.total,
    receipts: readCount(db, 'receipts'),
    activeShifts: readCount(db, 'active_shifts'),
    userPreferences: readCount(db, 'user_preferences'),
  };
}

function seedLegacyV6Database(dbPath: string): LegacySnapshot {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec(V6_DDL);

    const insertMig = db.prepare(
      'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)',
    );
    for (let version = 1; version <= 6; version += 1) {
      insertMig.run(version, TS);
    }

    const insertUser = db.prepare(
      'INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    insertUser.run(ADMIN_ID, 'admin_driver', 'scrypt$fakehash1', 'admin', TS);
    insertUser.run(MEMBER_ID, 'member_driver', 'scrypt$fakehash2', 'member', TS);

    db.prepare(
      `INSERT INTO invites (id, token_hash, created_by, expires_at, used_by, used_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run('inv-1', 'sha256-invite-token', ADMIN_ID, '2026-02-01T00:00:00.000Z', MEMBER_ID, TS, TS);

    db.prepare(
      `INSERT INTO sessions (id_hash, user_id, created_at, expires_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run('sha256-session-1', ADMIN_ID, TS, '2026-02-12T18:00:00.000Z', TS);

    const insertShift = db.prepare(
      `INSERT INTO shifts (
         id, user_id, shift_date, platform, start_odometer, end_odometer,
         gross_cents, tips_cents, notes, created_at, updated_at,
         started_at, ended_at, duration_minutes
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of [
      ['shift-1', '2026-01-10', 'DoorDash', 10000, 10085.5, 12000, 3500, 'Lunch rush', '2026-01-10T12:00:00.000Z', '2026-01-10T16:00:00.000Z', 240],
      ['shift-2', '2026-01-11', 'Uber Eats', 10085.5, 10140, 7800, 2200, 'Dinner', '2026-01-11T18:00:00.000Z', '2026-01-11T21:00:00.000Z', 180],
      ['shift-3', '2026-01-12', 'Instacart', 10140, 10200, 9500, 1800, 'Morning batches', '2026-01-12T12:00:00.000Z', '2026-01-12T15:30:00.000Z', 210],
    ] as const) {
      insertShift.run(row[0], ADMIN_ID, row[1], row[2], row[3], row[4], row[5], row[6], row[7], row[9], row[9], row[8], row[9], row[10]);
    }

    const insertExpense = db.prepare(
      `INSERT INTO expenses (
         id, user_id, expense_date, category, amount_cents, notes,
         created_at, updated_at, store, location, odometer, fuel_gallons, is_full_tank
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of [
      ['exp-fuel-1', '2026-01-10', 'fuel', 3500, 'Full fill anchor', '2026-01-10T11:00:00.000Z', 'Costco', 'Main St', 10000, 10, 1],
      ['exp-maint-1', '2026-01-11', 'maintenance', 6500, 'Oil change', '2026-01-11T10:00:00.000Z', 'Jiffy Lube', 'Oak Ave', 10100, null, null],
      ['exp-fuel-2', '2026-01-12', 'fuel', 2800, 'Top-off full tank', '2026-01-12T17:00:00.000Z', 'Shell', 'Pine Rd', 10240, 8, 1],
      ['exp-phone-1', '2026-01-12', 'phone', 4500, 'Monthly carrier plan', '2026-01-12T17:30:00.000Z', 'Carrier', '', null, null, null],
    ] as const) {
      insertExpense.run(row[0], ADMIN_ID, row[1], row[2], row[3], row[4], row[5], row[5], row[6], row[7], row[8], row[9], row[10]);
    }

    db.prepare(
      `INSERT INTO receipts (id, expense_id, user_id, mime_type, size_bytes, storage_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run('rcpt-1', 'exp-maint-1', ADMIN_ID, 'image/jpeg', 24576, `${ADMIN_ID}/rcpt-1.jpg`, TS);

    db.prepare(
      `INSERT INTO active_shifts (id, user_id, start_odometer, started_at, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run('active-1', ADMIN_ID, 10200, '2026-01-12T17:45:00.000Z', 'Evening shift', TS, TS);

    db.prepare(
      `INSERT INTO user_preferences (user_id, goal_enabled, daily_goal_cents, weekly_goal_cents, goal_basis, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(ADMIN_ID, 1, 15000, 90000, 'net', TS);

    return captureSnapshot(db);
  } finally {
    db.close();
  }
}

describe('SQLite migration v0.1.0 (v6) -> v2.0.0 (v13)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('upgrades a seeded v6 database to v13 with zero data loss and stays idempotent', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-mig-'));
    tempDirs.push(tempDir);
    const dbPath = path.join(tempDir, 'gigdocket.db');

    const before = seedLegacyV6Database(dbPath);
    const opened = openDatabase(dbPath);

    try {
      expect(opened.recoveredFromCorrupt).toBe(false);
      expect(opened.corruptBackupPath).toBeNull();

      const maxVer = opened.db
        .prepare('SELECT MAX(version) AS version FROM schema_migrations')
        .get() as { version: number };
      expect(maxVer.version).toBe(13);

      const quickCheck = opened.db.prepare('PRAGMA quick_check;').get() as Record<string, unknown>;
      expect(Object.values(quickCheck)[0]).toBe('ok');
      expect(captureSnapshot(opened.db)).toEqual(before);

      // Legacy v6 active shift preserved & v7/v10 deferred-odometer + stopsDelta flow works.
      const legacyActive = getActiveShift(opened.db, ADMIN_ID);
      expect(legacyActive?.startOdometer).toBe(10200);
      expect(legacyActive?.stopsCount).toBeNull();
      expect(legacyActive?.vehicleId).toBeNull();

      const deferredActive = startActiveShift(opened.db, MEMBER_ID, {
        startOdometer: null,
        notes: 'Started without odometer',
      });
      expect(deferredActive.startOdometer).toBeNull();
      expect(deferredActive.stopsCount).toBeNull();
      const updatedActive = updateActiveShiftStartOdometer(opened.db, MEMBER_ID, {
        startOdometer: 50000,
      });
      expect(updatedActive?.startOdometer).toBe(50000);
      const incrementedActive = updateActiveShiftStartOdometer(opened.db, MEMBER_ID, {
        stopsDelta: 1,
      });
      expect(incrementedActive?.stopsCount).toBe(1);

      // Legacy v6 shifts carry v8/v9 defaults cleanly.
      const legacyShifts = listShifts(opened.db, ADMIN_ID);
      expect(legacyShifts).toHaveLength(3);
      for (const shift of legacyShifts) {
        expect(shift.stopsCount).toBeNull();
        expect(shift.vehicleId).toBeNull();
        expect(shift.splits ?? []).toEqual([]);
      }

      // Legacy v6 preferences default weekStartDay to 'mon'.
      expect(getUserPreferences(opened.db, ADMIN_ID)).toMatchObject({
        goalEnabled: true,
        dailyGoalCents: 15000,
        weeklyGoalCents: 90000,
        goalBasis: 'net',
        weekStartDay: 'mon',
      });

      // Legacy v6 expenses have vehicleId null and fuel MPG computes exact 30.0.
      const legacyExpenses = listExpenses(opened.db, ADMIN_ID);
      expect(legacyExpenses).toHaveLength(4);
      for (const expense of legacyExpenses) {
        expect(expense.vehicleId).toBeNull();
      }
      const fuelResult = computeFuelEconomy(legacyExpenses);
      expect(fuelResult.summary.intervalCount).toBe(1);
      expect(fuelResult.summary.trackedMiles).toBe(240);
      expect(fuelResult.summary.avgMpg).toBe(30);

      // Zero-tap vehicles table starts empty and accepts a new default vehicle.
      expect(listVehicles(opened.db, ADMIN_ID)).toEqual([]);
      const vehicle = createVehicle(opened.db, ADMIN_ID, { name: 'Civic Hybrid' });
      expect(vehicle.isDefault).toBe(true);

      // Creating a v8 split shift with stopsCount & vehicleId succeeds cleanly.
      const splitShift = createShift(opened.db, ADMIN_ID, {
        shiftDate: '2026-01-13',
        platform: 'DoorDash',
        startOdometer: 10200,
        endOdometer: 10250,
        grossCents: 0,
        tipsCents: 0,
        stopsCount: 14,
        vehicleId: vehicle.id,
        splits: [
          { platform: 'DoorDash', grossCents: 4200, tipsCents: 1100 },
          { platform: 'Uber Eats', grossCents: 3100, tipsCents: 900 },
        ],
      });
      expect(splitShift).toMatchObject({
        stopsCount: 14,
        grossCents: 7300,
        tipsCents: 2000,
        vehicleId: vehicle.id,
      });
      expect(splitShift.splits).toHaveLength(2);

      // v12 import_presets: create, reject invalid entity_type, trigger updates updated_at, cascade delete.
      const shiftPreset = saveImportPreset(opened.db, ADMIN_ID, {
        name: 'DoorDash CSV',
        entityType: 'shift',
        columnMapping: { shiftDate: 'Date', gross: 'Gross ($)' },
      });
      expect(listImportPresets(opened.db, ADMIN_ID, 'shift')).toHaveLength(1);
      expect(() => {
        opened.db
          .prepare(
            `INSERT INTO import_presets (id, user_id, name, entity_type, column_mapping, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run('bad-preset', ADMIN_ID, 'Bad', 'invalid_type', '{}', TS, TS);
      }).toThrow();

      // Backdate updated_at so trg_import_presets_updated produces a visibly newer timestamp.
      opened.db
        .prepare('UPDATE import_presets SET updated_at = ? WHERE id = ?')
        .run('2020-01-01 00:00:00', shiftPreset.id);
      opened.db
        .prepare('UPDATE import_presets SET name = ? WHERE id = ?')
        .run('DoorDash Export', shiftPreset.id);
      const updatedPreset = listImportPresets(opened.db, ADMIN_ID, 'shift')[0];
      expect(updatedPreset?.name).toBe('DoorDash Export');
      expect(updatedPreset?.updatedAt).not.toBe('2020-01-01 00:00:00');

      expect(deleteImportPreset(opened.db, ADMIN_ID, shiftPreset.id)).toBe(true);
      expect(listImportPresets(opened.db, ADMIN_ID, 'shift')).toHaveLength(0);

      // Verify ON DELETE CASCADE on import_presets using a throwaway user.
      const cascadeUserId = 'cascade-preset-user';
      opened.db
        .prepare('INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(cascadeUserId, 'cascade_tmp', 'hash', 'member', TS);
      saveImportPreset(opened.db, cascadeUserId, {
        name: 'Temp Preset',
        entityType: 'expense',
        columnMapping: { amount: 'Total' },
      });
      expect(listImportPresets(opened.db, cascadeUserId)).toHaveLength(1);
      opened.db.prepare('DELETE FROM users WHERE id = ?').run(cascadeUserId);
      expect(listImportPresets(opened.db, cascadeUserId)).toHaveLength(0);

      // v13 import_batches: record shift + expense batches, list descending, undo deletes ONLY created IDs.
      const importedShiftId = withTransaction(opened.db, () => {
        const s = createShift(opened.db, ADMIN_ID, {
          shiftDate: '2026-01-14',
          platform: 'Grubhub',
          startOdometer: 10250,
          endOdometer: 10280,
          grossCents: 4400,
          tipsCents: 1200,
        });
        recordImportBatch(opened.db, {
          userId: ADMIN_ID,
          entityType: 'shift',
          fileName: 'shifts-import.csv',
          importedCount: 1,
          duplicateCount: 0,
          errorCount: 0,
          columnMapping: { shiftDate: 'Date', gross: 'Gross' },
          createdRowIds: [s.id],
        });
        return s.id;
      });
      const importedExpenseId = withTransaction(opened.db, () => {
        const e = createExpense(opened.db, ADMIN_ID, {
          expenseDate: '2026-01-14',
          category: 'supplies',
          amountCents: 1850,
          notes: 'Insulated bag',
        });
        recordImportBatch(opened.db, {
          userId: ADMIN_ID,
          entityType: 'expense',
          fileName: 'expenses-import.csv',
          importedCount: 1,
          duplicateCount: 0,
          errorCount: 0,
          columnMapping: { expenseDate: 'Date', amount: 'Amount' },
          createdRowIds: [e.id],
        });
        return e.id;
      });

      const batches = listImportBatches(opened.db, ADMIN_ID);
      expect(batches).toHaveLength(2);
      expect(batches[0]!.createdAt >= batches[1]!.createdAt).toBe(true);
      const shiftBatch = batches.find((b) => b.entityType === 'shift');
      const expenseBatch = batches.find((b) => b.entityType === 'expense');
      expect(shiftBatch).toBeDefined();
      expect(expenseBatch).toBeDefined();

      const shiftUndo = undoImportBatch(opened.db, ADMIN_ID, shiftBatch!.id);
      expect(shiftUndo).toMatchObject({ deletedCount: 1, alreadyMissingCount: 0 });
      const expenseUndo = undoImportBatch(opened.db, ADMIN_ID, expenseBatch!.id);
      expect(expenseUndo).toMatchObject({ deletedCount: 1, alreadyMissingCount: 0 });

      expect(listImportBatches(opened.db, ADMIN_ID)).toHaveLength(0);
      const remainingShifts = listShifts(opened.db, ADMIN_ID).map((s) => s.id);
      expect(remainingShifts).not.toContain(importedShiftId);
      for (const legacyId of ['shift-1', 'shift-2', 'shift-3']) {
        expect(remainingShifts).toContain(legacyId);
      }
      const remainingExpenses = listExpenses(opened.db, ADMIN_ID).map((e) => e.id);
      expect(remainingExpenses).not.toContain(importedExpenseId);
      for (const legacyId of ['exp-fuel-1', 'exp-maint-1', 'exp-fuel-2', 'exp-phone-1']) {
        expect(remainingExpenses).toContain(legacyId);
      }
    } finally {
      closeDatabase(opened.db);
    }

    // Re-opening must be strictly idempotent.
    const check = new DatabaseSync(dbPath, { readOnly: true });
    const countsBeforeReopen = (() => {
      try { return captureSnapshot(check); } finally { check.close(); }
    })();

    const reopened = openDatabase(dbPath);
    try {
      expect(reopened.recoveredFromCorrupt).toBe(false);
      const maxVer = reopened.db
        .prepare('SELECT MAX(version) AS version FROM schema_migrations')
        .get() as { version: number };
      expect(maxVer.version).toBe(13);
      expect(captureSnapshot(reopened.db)).toEqual(countsBeforeReopen);
    } finally {
      closeDatabase(reopened.db);
    }

    expect(collectDbDiagnosticsHealth({ dbPath })).toMatchObject({
      schemaVersion: 13,
      quickCheck: 'ok',
      corruptFileCount: 0,
    });
  });
});
