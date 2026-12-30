import { describe, expect, it } from 'vitest';
import {
  closeDatabase,
  createAuthService,
  createLogger,
  createShift,
  deleteShift,
  endActiveShift,
  getUserPreferences,
  listDistinctShiftPlatforms,
  listShifts,
  listShiftsPage,
  openDatabase,
  startActiveShift,
  updateShift,
  updateUserPreferences,
} from '../../src/core/index.js';

describe('SQLite v8: shift stops, multi-app splits, and weekStartDay', () => {
  it('migrates cleanly to v8 and defaults weekStartDay to mon and stopsCount to null', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const versionRow = db
        .prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations')
        .get() as { v: number };
      expect(versionRow.v).toBe(11);
      const logger = createLogger({ level: 'error' });
      const auth = createAuthService(db, { bootstrapToken: 'tok-v8', logger });
      const user = await auth.bootstrapAdmin({
        username: 'driver_v8',
        password: 'strong-password-123456',
        bootstrapToken: 'tok-v8',
      });

      expect(getUserPreferences(db, user.id).weekStartDay).toBe('mon');
      const updatedPrefs = updateUserPreferences(db, user.id, {
        weekStartDay: 'sun',
      });
      expect(updatedPrefs.weekStartDay).toBe('sun');

      const single = createShift(db, user.id, {
        shiftDate: '2026-12-28',
        platform: 'Uber',
        startOdometer: 1000,
        endOdometer: 1040,
        grossCents: 6000,
        tipsCents: 1500,
        stopsCount: 0,
      });
      expect(single.stopsCount).toBe(0);
      expect(single.splits).toBeUndefined();

      const splitRowCount = db
        .prepare('SELECT COUNT(*) AS cnt FROM shift_splits')
        .get() as { cnt: number };
      expect(splitRowCount.cnt).toBe(0);
    } finally {
      closeDatabase(db);
    }
  });

  it('persists, updates, filters, and cascades multi-app shift_splits atomically', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const logger = createLogger({ level: 'error' });
      const auth = createAuthService(db, { bootstrapToken: 'tok-splits', logger });
      const user = await auth.bootstrapAdmin({
        username: 'splitter',
        password: 'strong-password-123456',
        bootstrapToken: 'tok-splits',
      });

      const created = createShift(db, user.id, {
        shiftDate: '2026-12-28',
        platform: 'DoorDash',
        startOdometer: 5000,
        endOdometer: 5060,
        grossCents: 100, // Overridden by exact split sum
        tipsCents: 50,
        stopsCount: 18,
        splits: [
          { platform: 'DoorDash', grossCents: 5000, tipsCents: 2000 },
          { platform: 'Uber Eats', grossCents: 3000, tipsCents: 1000 },
        ],
      });

      expect(created.platform).toBe('DoorDash + Uber Eats');
      expect(created.grossCents).toBe(8000);
      expect(created.tipsCents).toBe(3000);
      expect(created.stopsCount).toBe(18);
      expect(created.splits).toHaveLength(2);

      // List & history page hydrate splits cleanly and filter by split leg.
      const listed = listShifts(db, user.id);
      expect(listed[0]?.splits).toHaveLength(2);
      expect(listDistinctShiftPlatforms(db, user.id)).toEqual([
        'DoorDash',
        'DoorDash + Uber Eats',
        'Uber Eats',
      ]);

      const filteredByLeg = listShiftsPage(db, user.id, { platform: 'uber eats' });
      expect(filteredByLeg.totalCount).toBe(1);
      const searchedByLeg = listShiftsPage(db, user.id, { query: 'ubEr' });
      expect(searchedByLeg.totalCount).toBe(1);

      // Update back to single-app clears split rows.
      const updated = updateShift(db, user.id, created.id, {
        shiftDate: '2026-12-28',
        platform: 'Instacart',
        startOdometer: 5000,
        endOdometer: 5060,
        grossCents: 9500,
        tipsCents: 2500,
        stopsCount: 12,
        splits: [],
      });
      expect(updated?.platform).toBe('Instacart');
      expect(updated?.stopsCount).toBe(12);
      expect(updated?.splits).toBeUndefined();

      const afterClear = db
        .prepare('SELECT COUNT(*) AS cnt FROM shift_splits')
        .get() as { cnt: number };
      expect(afterClear.cnt).toBe(0);

      // Live shift end supports splits and stopsCount + cascade delete.
      startActiveShift(db, user.id, {
        startOdometer: 5100,
        startedAt: '2026-12-29T10:00:00.000Z',
      });
      const ended = endActiveShift(db, user.id, {
        endOdometer: 5150,
        platform: 'Lyft',
        grossCents: 0,
        stopsCount: 9,
        endedAt: '2026-12-29T12:00:00.000Z',
        splits: [
          { platform: 'Lyft', grossCents: 3000, tipsCents: 500 },
          { platform: 'Spark', grossCents: 4000, tipsCents: 1000 },
        ],
      });
      expect(ended.platform).toBe('Lyft + Spark');
      expect(ended.grossCents).toBe(7000);
      expect(ended.tipsCents).toBe(1500);
      expect(ended.stopsCount).toBe(9);
      expect(ended.splits).toHaveLength(2);

      expect(deleteShift(db, user.id, ended.id)).toBe(true);
      const afterDelete = db
        .prepare('SELECT COUNT(*) AS cnt FROM shift_splits')
        .get() as { cnt: number };
      expect(afterDelete.cnt).toBe(0);
    } finally {
      closeDatabase(db);
    }
  });
});
