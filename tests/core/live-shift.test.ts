import { describe, expect, it } from 'vitest';
import {
  cancelActiveShift,
  closeDatabase,
  createAuthService,
  endActiveShift,
  getActiveShift,
  listShifts,
  openDatabase,
  startActiveShift,
  updateActiveShiftStartOdometer,
} from '../../src/core/index.js';

describe('Live shift lifecycle', () => {
  it('starts, blocks double-start, atomically ends with duration, and cancels', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const auth = createAuthService(db, { bootstrapToken: 'boot-secret-xyz' });
      const admin = await auth.bootstrapAdmin({
        username: 'driver1',
        password: 'driver-strong-password-123',
        bootstrapToken: 'boot-secret-xyz',
      });

      expect(getActiveShift(db, admin.id)).toBeNull();
      expect(cancelActiveShift(db, admin.id)).toBe(false);

      const active = startActiveShift(db, admin.id, {
        startOdometer: 10000.5,
        startedAt: '2026-12-28T10:00:00.000Z',
        notes: 'Morning rush',
      });
      expect(active.startOdometer).toBe(10000.5);
      expect(getActiveShift(db, admin.id)?.id).toBe(active.id);

      // Cannot start a second concurrent shift
      expect(() =>
        startActiveShift(db, admin.id, {
          startOdometer: 10010,
          startedAt: '2026-12-28T10:15:00.000Z',
        }),
      ).toThrow();

      // Cannot end with endOdometer <= startOdometer
      expect(() =>
        endActiveShift(db, admin.id, {
          endOdometer: 10000.5,
          platform: 'Uber',
          grossCents: 5000,
          endedAt: '2026-12-28T12:00:00.000Z',
        }),
      ).toThrow();
      expect(getActiveShift(db, admin.id)).not.toBeNull();

      // Atomic end moves shift to shifts and clears active_shifts
      const completed = endActiveShift(db, admin.id, {
        endOdometer: 10045.5,
        platform: 'Uber',
        grossCents: 8500,
        tipsCents: 1500,
        endedAt: '2026-12-28T12:30:00.000Z',
      });
      expect(completed.durationMinutes).toBe(150);
      expect(completed.notes).toBe('Morning rush');
      expect(completed.shiftDate).toBe('2026-12-28');
      expect(getActiveShift(db, admin.id)).toBeNull();
      expect(listShifts(db, admin.id)).toHaveLength(1);

      // Cancel flow
      startActiveShift(db, admin.id, {
        startOdometer: 10050,
        startedAt: '2026-12-28T14:00:00.000Z',
      });
      expect(cancelActiveShift(db, admin.id)).toBe(true);
      expect(getActiveShift(db, admin.id)).toBeNull();
    } finally {
      closeDatabase(db);
    }
  });

  it('supports starting without startOdometer, adding it later, and ending with fallback', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const auth = createAuthService(db, { bootstrapToken: 'boot-secret-xyz' });
      const admin = await auth.bootstrapAdmin({
        username: 'driver2',
        password: 'driver-strong-password-123',
        bootstrapToken: 'boot-secret-xyz',
      });

      const pending = startActiveShift(db, admin.id, {
        startedAt: '2026-12-29T09:00:00.000Z',
        notes: 'Timer before car',
      });
      expect(pending.startOdometer).toBeNull();
      expect(getActiveShift(db, admin.id)?.startOdometer).toBeNull();

      // Cannot end while start odometer is still missing
      expect(() =>
        endActiveShift(db, admin.id, {
          endOdometer: 10040,
          platform: 'Uber',
          grossCents: 5000,
          endedAt: '2026-12-29T11:00:00.000Z',
        }),
      ).toThrow(/Start odometer is required/);

      // Update start odometer when at the car
      const updated = updateActiveShiftStartOdometer(db, admin.id, {
        startOdometer: 10010,
      });
      expect(updated?.startOdometer).toBe(10010);

      const done = endActiveShift(db, admin.id, {
        endOdometer: 10040,
        platform: 'Uber',
        grossCents: 5000,
        endedAt: '2026-12-29T11:00:00.000Z',
      });
      expect(done.startOdometer).toBe(10010);
      expect(done.endOdometer).toBe(10040);

      // Fallback start odometer provided directly on end
      startActiveShift(db, admin.id, {
        startedAt: '2026-12-29T12:00:00.000Z',
      });
      const fallbackDone = endActiveShift(db, admin.id, {
        startOdometer: 10050,
        endOdometer: 10080,
        platform: 'DoorDash',
        grossCents: 4200,
        endedAt: '2026-12-29T13:00:00.000Z',
      });
      expect(fallbackDone.startOdometer).toBe(10050);
    } finally {
      closeDatabase(db);
    }
  });
});
