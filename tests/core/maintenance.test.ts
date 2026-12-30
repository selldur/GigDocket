import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addMonthsIsoDate,
  completeMaintenanceEvent,
  computeMaintenanceStatus,
  countDueMaintenance,
  createExpense,
  createMaintenanceEvent,
  createShift,
  createVehicle,
  deleteMaintenanceEvent,
  diffIsoDays,
  getCurrentOdometersByVehicle,
  listMaintenanceEvents,
  newMaintenanceEventSchema,
  openDatabase,
  resolveEventOdometer,
  updateMaintenanceEvent,
} from '../../src/core/index.js';

function createTestUser(db: ReturnType<typeof openDatabase>['db'], id: string, username: string) {
  db.prepare(
    'INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(id, username, 'hash', 'member', new Date().toISOString());
}

describe('maintenance calculations and repository', () => {
  let tmpDir: string;
  let db: ReturnType<typeof openDatabase>['db'];

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-maint-'));
    db = openDatabase(path.join(tmpDir, 'test.db')).db;
    createTestUser(db, 'user-1', 'driver1');
    createTestUser(db, 'user-2', 'driver2');
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('adds months with UTC end-of-month clamping and computes day diffs', () => {
    expect(addMonthsIsoDate('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsIsoDate('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonthsIsoDate('2026-06-15', 6)).toBe('2026-12-15');
    expect(diffIsoDays('2026-12-01', '2026-12-15')).toBe(14);
    expect(diffIsoDays('2026-12-15', '2026-12-10')).toBe(-5);

    expect(
      newMaintenanceEventSchema.safeParse({
        name: 'Oil Change',
        lastServiceDate: '2026-02-31',
      }).success,
    ).toBe(false);
    expect(
      newMaintenanceEventSchema.safeParse({
        name: 'Oil Change',
        lastServiceDate: '2026-02-28',
      }).success,
    ).toBe(true);
  });

  it('classifies overdue, due_soon, ok, and unconfigured events accurately', () => {
    const base = {
      id: 'ev-1',
      userId: 'user-1',
      vehicleId: null,
      name: 'Oil Change',
      odometerInterval: 5000,
      monthInterval: 6,
      lastServiceOdometer: 40000,
      lastServiceDate: '2026-06-01',
      notes: '',
      archivedAt: null,
      createdAt: '2026-06-01T00:00:00.000Z',
      updatedAt: '2026-06-01T00:00:00.000Z',
    };

    const overdue = computeMaintenanceStatus(base, 45200, '2026-10-01');
    expect(overdue.urgency).toBe('overdue');
    expect(overdue.milesRemaining).toBe(-200);
    expect(overdue.summaryText).toContain('Overdue');

    const dueSoon = computeMaintenanceStatus(base, 44600, '2026-10-01');
    expect(dueSoon.urgency).toBe('due_soon');
    expect(dueSoon.milesRemaining).toBe(400);

    const ok = computeMaintenanceStatus(base, 42000, '2026-08-01');
    expect(ok.urgency).toBe('ok');
    expect(ok.milesRemaining).toBe(3000);

    const unconfigured = computeMaintenanceStatus(
      { ...base, odometerInterval: null, monthInterval: null },
      42000,
      '2026-08-01',
    );
    expect(unconfigured.urgency).toBe('unconfigured');

    const counts = countDueMaintenance([overdue, dueSoon, ok, unconfigured]);
    expect(counts).toEqual({ overdue: 1, dueSoon: 1, attentionCount: 2 });
  });

  it('derives current odometers per vehicle and supports 1-tap Mark Done', () => {
    const civic = createVehicle(db, 'user-1', { name: '2019 Civic', isDefault: true });
    const prius = createVehicle(db, 'user-1', { name: '2022 Prius' });

    createShift(db, 'user-1', {
      shiftDate: '2026-12-01',
      platform: 'Uber',
      startOdometer: 40000,
      endOdometer: 45120,
      grossCents: 9000,
      vehicleId: civic.id,
    });
    createExpense(db, 'user-1', {
      expenseDate: '2026-12-02',
      category: 'fuel',
      amountCents: 3500,
      odometer: 18400,
      fuelGallons: 10,
      isFullTank: true,
      vehicleId: prius.id,
    });

    const odometers = getCurrentOdometersByVehicle(db, 'user-1');
    expect(odometers.globalMax).toBe(45120);
    expect(resolveEventOdometer(civic.id, odometers)).toBe(45120);
    expect(resolveEventOdometer(prius.id, odometers)).toBe(18400);

    const oil = createMaintenanceEvent(db, 'user-1', {
      name: 'Oil Change',
      vehicleId: civic.id,
      odometerInterval: 5000,
      monthInterval: 6,
      lastServiceOdometer: 40000,
      lastServiceDate: '2026-06-01',
    });

    // Cross-user vehicle IDOR blocked
    expect(() =>
      createMaintenanceEvent(db, 'user-2', { name: 'Tires', vehicleId: civic.id }),
    ).toThrow('Vehicle not found');

    const completed = completeMaintenanceEvent(db, 'user-1', oil.id, {}, '2026-12-30');
    expect(completed?.lastServiceOdometer).toBe(45120);
    expect(completed?.lastServiceDate).toBe('2026-12-30');

    const status = computeMaintenanceStatus(completed!, 45120, '2026-12-30');
    expect(status.urgency).toBe('ok');
    expect(status.nextDueOdometer).toBe(50120);

    const archived = updateMaintenanceEvent(db, 'user-1', oil.id, { archived: true });
    expect(archived?.archivedAt).not.toBeNull();
    expect(listMaintenanceEvents(db, 'user-1')).toHaveLength(0);
    expect(listMaintenanceEvents(db, 'user-1', { includeArchived: true })).toHaveLength(1);
    expect(deleteMaintenanceEvent(db, 'user-1', oil.id)).toBe(true);
  });
});
