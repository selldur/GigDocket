import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ActiveShift,
  EndShiftInput,
  Shift,
  StartShiftInput,
  UpdateActiveShiftInput,
} from '../types.js';
import {
  computeDurationMinutes,
  endShiftSchema,
  startShiftSchema,
  updateActiveShiftSchema,
} from '../validation.js';
import { withTransaction } from './client.js';
import { mapActiveShiftRow } from './rowMappers.js';
import {
  normalizeShiftSplitsInput,
  replaceShiftSplits,
} from './shiftSplitsRepo.js';
import { assertOwnedVehicleId } from './vehiclesRepo.js';

/** Returns the currently active live shift for `userId`, or null if none exists. */
export function getActiveShift(
  db: DatabaseSync,
  userId: string,
): ActiveShift | null {
  const row = db
    .prepare(
      `SELECT id, user_id, start_odometer, vehicle_id, started_at, notes, created_at, updated_at
       FROM active_shifts
       WHERE user_id = ?`,
    )
    .get(userId);
  return row ? mapActiveShiftRow(row) : null;
}

/** Starts a live shift for `userId`. Throws if an active shift is already in progress. */
export function startActiveShift(
  db: DatabaseSync,
  userId: string,
  input: StartShiftInput,
): ActiveShift {
  const parsed = startShiftSchema.parse(input);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const startedAt = parsed.startedAt ?? now;
  const startOdometer = parsed.startOdometer ?? null;
  const notes = parsed.notes ?? '';

  const vehicleId = withTransaction(db, () => {
    const existing = db
      .prepare('SELECT id FROM active_shifts WHERE user_id = ?')
      .get(userId);
    if (existing) {
      throw new Error('An active shift is already in progress');
    }

    const verifiedVehicleId = assertOwnedVehicleId(db, userId, parsed.vehicleId);

    db.prepare(
      `INSERT INTO active_shifts (
        id, user_id, start_odometer, vehicle_id, started_at, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, userId, startOdometer, verifiedVehicleId, startedAt, notes, now, now);

    return verifiedVehicleId;
  });

  return {
    id,
    userId,
    startOdometer,
    vehicleId,
    startedAt,
    notes,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Sets or updates `startOdometer` on the currently active live shift for `userId`.
 * Returns `null` if no active shift exists.
 */
export function updateActiveShiftStartOdometer(
  db: DatabaseSync,
  userId: string,
  input: UpdateActiveShiftInput,
): ActiveShift | null {
  const parsed = updateActiveShiftSchema.parse(input);
  const now = new Date().toISOString();

  return withTransaction<ActiveShift | null>(db, () => {
    const result = db
      .prepare(
        `UPDATE active_shifts
         SET start_odometer = ?, updated_at = ?
         WHERE user_id = ?`,
      )
      .run(parsed.startOdometer, now, userId);
    if (Number(result.changes) === 0) {
      return null;
    }
    return getActiveShift(db, userId);
  });
}

/**
 * Atomically ends the active shift for `userId`, computes `durationMinutes`,
 * inserts the completed shift into `shifts`, and clears `active_shifts`.
 */
export function endActiveShift(
  db: DatabaseSync,
  userId: string,
  input: EndShiftInput,
): Shift {
  const parsed = endShiftSchema.parse(input);
  const shiftId = crypto.randomUUID();
  const now = new Date().toISOString();

  return withTransaction<Shift>(db, () => {
    const row = db
      .prepare(
        `SELECT id, user_id, start_odometer, vehicle_id, started_at, notes, created_at, updated_at
         FROM active_shifts
         WHERE user_id = ?`,
      )
      .get(userId);
    if (!row) {
      throw new Error('No active shift in progress');
    }

    const active = mapActiveShiftRow(row);
    const startOdometer = active.startOdometer ?? parsed.startOdometer ?? null;
    if (startOdometer === null) {
      throw new Error('Start odometer is required before ending shift');
    }
    if (parsed.endOdometer <= startOdometer) {
      throw new Error('End odometer must be strictly greater than start odometer');
    }

    const endedAt = parsed.endedAt ?? now;
    const durationMinutes = computeDurationMinutes(active.startedAt, endedAt);
    const shiftDate = parsed.shiftDate ?? active.startedAt.slice(0, 10);
    const normalized = normalizeShiftSplitsInput(
      parsed.platform,
      parsed.grossCents,
      parsed.tipsCents ?? 0,
      parsed.splits,
    );
    const stopsCount = parsed.stopsCount ?? null;
    const notes = parsed.notes !== undefined ? parsed.notes : active.notes;
    const rawVehicleId =
      parsed.vehicleId !== undefined ? parsed.vehicleId : (active.vehicleId ?? null);
    const vehicleId = assertOwnedVehicleId(db, userId, rawVehicleId);

    db.prepare(
      `INSERT INTO shifts (
        id, user_id, shift_date, platform, start_odometer, end_odometer,
        gross_cents, tips_cents, stops_count, vehicle_id, notes, started_at, ended_at, duration_minutes,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      shiftId,
      userId,
      shiftDate,
      normalized.platform,
      startOdometer,
      parsed.endOdometer,
      normalized.grossCents,
      normalized.tipsCents,
      stopsCount,
      vehicleId,
      notes,
      active.startedAt,
      endedAt,
      durationMinutes,
      now,
      now,
    );

    const createdSplits = replaceShiftSplits(
      db,
      userId,
      shiftId,
      normalized.splits,
      now,
    );

    db.prepare('DELETE FROM active_shifts WHERE id = ? AND user_id = ?').run(
      active.id,
      userId,
    );

    return {
      id: shiftId,
      userId,
      shiftDate,
      platform: normalized.platform,
      startOdometer,
      endOdometer: parsed.endOdometer,
      grossCents: normalized.grossCents,
      tipsCents: normalized.tipsCents,
      stopsCount,
      ...(createdSplits.length > 0 ? { splits: createdSplits } : {}),
      vehicleId,
      notes,
      startedAt: active.startedAt,
      endedAt,
      durationMinutes,
      createdAt: now,
      updatedAt: now,
    };
  });
}

/** Cancels and deletes the active shift for `userId`. Returns true if one was deleted. */
export function cancelActiveShift(db: DatabaseSync, userId: string): boolean {
  const result = db
    .prepare('DELETE FROM active_shifts WHERE user_id = ?')
    .run(userId);
  return Number(result.changes) > 0;
}
