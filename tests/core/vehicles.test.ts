import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '../../src/core/db/client.js';
import { runMigrations } from '../../src/core/db/schema.js';
import {
  cancelActiveShift,
  endActiveShift,
  startActiveShift,
} from '../../src/core/db/activeShiftsRepo.js';
import { createExpense, listExpenses } from '../../src/core/db/expensesRepo.js';
import { listFuelAnchorChainBefore } from '../../src/core/db/fuelQueries.js';
import { listExpensesPage, listShiftsPage } from '../../src/core/db/historyQueries.js';
import { createShift, listShifts } from '../../src/core/db/shiftsRepo.js';
import {
  assertOwnedVehicleId,
  createVehicle,
  deleteVehicle,
  getVehicleById,
  listVehicles,
  updateVehicle,
} from '../../src/core/db/vehiclesRepo.js';
import { computeFuelEconomy } from '../../src/core/fuel.js';
import type { Expense } from '../../src/core/types.js';

function seedUser(db: DatabaseSync, id: string, username: string): void {
  const now = '2026-12-01T00:00:00.000Z';
  db.prepare(
    `INSERT INTO users (id, username, password_hash, role, created_at)
     VALUES (?, ?, 'hash', 'member', ?)`,
  ).run(id, username, now);
}

function makeFuel(
  overrides: Partial<Expense> & Pick<Expense, 'id' | 'expenseDate' | 'amountCents'>,
): Expense {
  return {
    userId: 'u1',
    category: 'fuel',
    store: 'Shell',
    location: '',
    odometer: 10000,
    fuelGallons: 10,
    isFullTank: true,
    vehicleId: null,
    notes: '',
    receipt: null,
    createdAt: `${overrides.expenseDate}T12:00:00.000Z`,
    updatedAt: `${overrides.expenseDate}T12:00:00.000Z`,
    ...overrides,
  };
}

describe('vehiclesRepo & schema v9', () => {
  it('migrates legacy v8 rows with vehicleId: null', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    try {
      // Bootstrap a v8 database shape directly to verify the v8 -> v9 ALTER TABLE path.
      db.exec(`
        CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
        INSERT INTO schema_migrations (version, applied_at) VALUES (8, '2026-12-01T00:00:00.000Z');
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          username TEXT NOT NULL UNIQUE COLLATE NOCASE,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK(role IN ('admin', 'member')),
          created_at TEXT NOT NULL
        );
        CREATE TABLE shifts (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          shift_date TEXT NOT NULL,
          platform TEXT NOT NULL,
          start_odometer REAL NOT NULL,
          end_odometer REAL NOT NULL,
          gross_cents INTEGER NOT NULL,
          tips_cents INTEGER NOT NULL DEFAULT 0,
          stops_count INTEGER,
          notes TEXT NOT NULL DEFAULT '',
          started_at TEXT,
          ended_at TEXT,
          duration_minutes INTEGER,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE active_shifts (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
          start_odometer REAL,
          started_at TEXT NOT NULL,
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE expenses (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expense_date TEXT NOT NULL,
          category TEXT NOT NULL,
          amount_cents INTEGER NOT NULL,
          store TEXT NOT NULL DEFAULT '',
          location TEXT NOT NULL DEFAULT '',
          odometer REAL,
          fuel_gallons REAL,
          is_full_tank INTEGER,
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE receipts (
          id TEXT PRIMARY KEY,
          expense_id TEXT NOT NULL UNIQUE REFERENCES expenses(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          mime_type TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          storage_key TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE shift_splits (
          id TEXT PRIMARY KEY,
          shift_id TEXT NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          platform TEXT NOT NULL,
          gross_cents INTEGER NOT NULL,
          tips_cents INTEGER NOT NULL DEFAULT 0,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
      `);
      seedUser(db, 'u1', 'legacy_driver');
      db.prepare(
        `INSERT INTO shifts (
          id, user_id, shift_date, platform, start_odometer, end_odometer,
          gross_cents, tips_cents, notes, created_at, updated_at
        ) VALUES ('s1', 'u1', '2026-12-01', 'DoorDash', 100, 150, 5000, 1000, '', '2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z')`,
      ).run();
      db.prepare(
        `INSERT INTO expenses (
          id, user_id, expense_date, category, amount_cents, odometer, fuel_gallons,
          is_full_tank, notes, created_at, updated_at
        ) VALUES ('e1', 'u1', '2026-12-01', 'fuel', 3500, 150, 10, 1, '', '2026-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z')`,
      ).run();

      const version = runMigrations(db);
      expect(version).toBe(12);

      const shifts = listShifts(db, 'u1');
      expect(shifts).toHaveLength(1);
      expect(shifts[0]?.vehicleId).toBeNull();

      const expenses = listExpenses(db, 'u1');
      expect(expenses).toHaveLength(1);
      expect(expenses[0]?.vehicleId).toBeNull();
    } finally {
      db.close();
    }
  });

  it('enforces vehicle CRUD and atomic single-default invariant', () => {
    const { db } = openDatabase(':memory:');
    try {
      seedUser(db, 'u1', 'driver1');

      const v1 = createVehicle(db, 'u1', { name: '2019 Civic' });
      expect(v1.isDefault).toBe(true);
      expect(v1.archivedAt).toBeNull();

      const v2 = createVehicle(db, 'u1', { name: '2022 Prius' });
      expect(v2.isDefault).toBe(false);

      const v3 = createVehicle(db, 'u1', { name: '2020 Corolla', isDefault: true });
      expect(v3.isDefault).toBe(true);
      expect(getVehicleById(db, 'u1', v1.id)?.isDefault).toBe(false);

      const updated = updateVehicle(db, 'u1', v2.id, { isDefault: true });
      expect(updated?.isDefault).toBe(true);
      expect(getVehicleById(db, 'u1', v3.id)?.isDefault).toBe(false);

      const archived = updateVehicle(db, 'u1', v2.id, { archived: true });
      expect(archived?.archivedAt).not.toBeNull();
      expect(archived?.isDefault).toBe(false);

      const activeOnly = listVehicles(db, 'u1');
      expect(activeOnly.map((v) => v.id)).toEqual([v1.id, v3.id]);

      const withArchived = listVehicles(db, 'u1', { includeArchived: true });
      expect(withArchived).toHaveLength(3);
      expect(withArchived[2]?.id).toBe(v2.id);
    } finally {
      closeDatabase(db);
    }
  });

  it('rejects cross-user IDOR vehicle references and preserves rows on delete (SET NULL)', () => {
    const { db } = openDatabase(':memory:');
    try {
      seedUser(db, 'u1', 'driver1');
      seedUser(db, 'u2', 'driver2');

      const car1 = createVehicle(db, 'u1', { name: 'Driver1 Car' });
      const car2 = createVehicle(db, 'u2', { name: 'Driver2 Car' });

      expect(assertOwnedVehicleId(db, 'u1', null)).toBeNull();
      expect(assertOwnedVehicleId(db, 'u1', undefined)).toBeNull();
      expect(assertOwnedVehicleId(db, 'u1', car1.id)).toBe(car1.id);
      expect(() => assertOwnedVehicleId(db, 'u1', car2.id)).toThrow('Vehicle not found');

      expect(() =>
        createShift(db, 'u1', {
          shiftDate: '2026-12-10',
          platform: 'Uber',
          startOdometer: 100,
          endOdometer: 120,
          grossCents: 2500,
          vehicleId: car2.id,
        }),
      ).toThrow('Vehicle not found');

      expect(() =>
        createExpense(db, 'u1', {
          expenseDate: '2026-12-10',
          category: 'fuel',
          amountCents: 3000,
          odometer: 120,
          fuelGallons: 8,
          vehicleId: car2.id,
        }),
      ).toThrow('Vehicle not found');

      const shift = createShift(db, 'u1', {
        shiftDate: '2026-12-10',
        platform: 'Uber',
        startOdometer: 100,
        endOdometer: 150,
        grossCents: 5000,
        vehicleId: car1.id,
      });
      const expense = createExpense(db, 'u1', {
        expenseDate: '2026-12-10',
        category: 'fuel',
        amountCents: 3500,
        odometer: 150,
        fuelGallons: 10,
        vehicleId: car1.id,
      });

      expect(listShiftsPage(db, 'u1', { vehicleId: car1.id }).totalCount).toBe(1);
      expect(listExpensesPage(db, 'u1', { vehicleId: car1.id }).totalCount).toBe(1);

      expect(deleteVehicle(db, 'u2', car1.id)).toBe(false);
      expect(deleteVehicle(db, 'u1', car1.id)).toBe(true);

      const shiftsAfter = listShifts(db, 'u1');
      expect(shiftsAfter.find((s) => s.id === shift.id)?.vehicleId).toBeNull();
      const expensesAfter = listExpenses(db, 'u1');
      expect(expensesAfter.find((e) => e.id === expense.id)?.vehicleId).toBeNull();

      // Active shift carries vehicleId to completed shift unless overridden.
      const car1b = createVehicle(db, 'u1', { name: 'Driver1 Car B' });
      const active = startActiveShift(db, 'u1', {
        startOdometer: 200,
        vehicleId: car1b.id,
      });
      expect(active.vehicleId).toBe(car1b.id);
      const finished = endActiveShift(db, 'u1', {
        endOdometer: 250,
        platform: 'DoorDash',
        grossCents: 4000,
      });
      expect(finished.vehicleId).toBe(car1b.id);
      expect(cancelActiveShift(db, 'u1')).toBe(false);
    } finally {
      closeDatabase(db);
    }
  });
});

describe('multi-vehicle MPG & anchor chain isolation', () => {
  it('computes independent odometer/partial chains across interleaved vehicles', () => {
    const carAFull1 = makeFuel({
      id: 'a1',
      expenseDate: '2026-12-01',
      amountCents: 3000,
      odometer: 50000,
      fuelGallons: 10,
      vehicleId: 'car-a',
    });
    const carBFull1 = makeFuel({
      id: 'b1',
      expenseDate: '2026-12-02',
      amountCents: 3500,
      odometer: 12000,
      fuelGallons: 10,
      vehicleId: 'car-b',
    });
    const carAPartial = makeFuel({
      id: 'a2',
      expenseDate: '2026-12-03',
      amountCents: 1500,
      odometer: 50150,
      fuelGallons: 5,
      isFullTank: false,
      vehicleId: 'car-a',
    });
    const carBFull2 = makeFuel({
      id: 'b2',
      expenseDate: '2026-12-04',
      amountCents: 3600,
      odometer: 12400, // 400 mi / 10 gal = 40.0 MPG
      fuelGallons: 10,
      vehicleId: 'car-b',
    });
    const carAFull2 = makeFuel({
      id: 'a3',
      expenseDate: '2026-12-05',
      amountCents: 1500,
      odometer: 50300, // 300 mi / (5 + 5) gal = 30.0 MPG
      fuelGallons: 5,
      vehicleId: 'car-a',
    });

    const result = computeFuelEconomy([
      carAFull1,
      carBFull1,
      carAPartial,
      carBFull2,
      carAFull2,
    ]);

    expect(result.intervalsByExpenseId.get('a3')?.mpg).toBe(30);
    expect(result.intervalsByExpenseId.get('a3')?.mergedPartialCount).toBe(1);
    expect(result.intervalsByExpenseId.get('b2')?.mpg).toBe(40);
    expect(result.intervalsByExpenseId.get('b2')?.mergedPartialCount).toBe(0);
    expect(result.summary.intervalCount).toBe(2);
    expect(result.summary.trackedMiles).toBe(700);
    expect(result.summary.lastTankMpg).toBe(30); // a3 (Dec 5) is latest chronologically
    expect(result.summary.avgMpg).toBe(35); // 700 / 20
  });

  it('fetches separate prior full-tank anchors and partials per vehicle_id', () => {
    const { db } = openDatabase(':memory:');
    try {
      seedUser(db, 'u1', 'driver1');
      const carA = createVehicle(db, 'u1', { name: 'Civic' });
      const carB = createVehicle(db, 'u1', { name: 'Prius' });

      createExpense(db, 'u1', {
        expenseDate: '2026-11-20',
        category: 'fuel',
        amountCents: 3000,
        odometer: 50000,
        fuelGallons: 10,
        isFullTank: true,
        vehicleId: carA.id,
      });
      createExpense(db, 'u1', {
        expenseDate: '2026-11-25',
        category: 'fuel',
        amountCents: 1500,
        odometer: 50150,
        fuelGallons: 5,
        isFullTank: false,
        vehicleId: carA.id,
      });
      createExpense(db, 'u1', {
        expenseDate: '2026-11-22',
        category: 'fuel',
        amountCents: 2800,
        odometer: 10000,
        fuelGallons: 8,
        isFullTank: true,
        vehicleId: carB.id,
      });

      const anchors = listFuelAnchorChainBefore(db, 'u1', '2026-12-01');
      expect(anchors).toHaveLength(3);

      const periodCarA = createExpense(db, 'u1', {
        expenseDate: '2026-12-02',
        category: 'fuel',
        amountCents: 1500,
        odometer: 50300,
        fuelGallons: 5,
        isFullTank: true,
        vehicleId: carA.id,
      });
      const periodCarB = createExpense(db, 'u1', {
        expenseDate: '2026-12-03',
        category: 'fuel',
        amountCents: 3200,
        odometer: 10400,
        fuelGallons: 8,
        isFullTank: true,
        vehicleId: carB.id,
      });

      const result = computeFuelEconomy([periodCarA, periodCarB], anchors);
      expect(result.intervalsByExpenseId.get(periodCarA.id)?.mpg).toBe(30);
      expect(result.intervalsByExpenseId.get(periodCarB.id)?.mpg).toBe(50);
    } finally {
      closeDatabase(db);
    }
  });
});
