import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { NewShiftInput, Shift } from '../types.js';
import { computeDurationMinutes, newShiftSchema } from '../validation.js';
import { withTransaction } from './client.js';
import {
  buildListFilter,
  mapShiftRow,
  type ListFilterOptions,
} from './rowMappers.js';
import {
  attachSplitsToShifts,
  normalizeShiftSplitsInput,
  replaceShiftSplits,
} from './shiftSplitsRepo.js';
import { assertOwnedVehicleId } from './vehiclesRepo.js';

/** Validates and inserts a shift owned by `userId`. */
export function createShift(
  db: DatabaseSync,
  userId: string,
  input: NewShiftInput,
): Shift {
  const parsed = newShiftSchema.parse(input);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const normalized = normalizeShiftSplitsInput(
    parsed.platform,
    parsed.grossCents,
    parsed.tipsCents ?? 0,
    parsed.splits,
  );
  const stopsCount = parsed.stopsCount ?? null;
  const notes = parsed.notes ?? '';
  const startedAt = parsed.startedAt ?? null;
  const endedAt = parsed.endedAt ?? null;
  const durationMinutes =
    startedAt !== null && endedAt !== null
      ? computeDurationMinutes(startedAt, endedAt)
      : null;

  const result = withTransaction(db, () => {
    const vehicleId = assertOwnedVehicleId(db, userId, parsed.vehicleId);
    db.prepare(
      `INSERT INTO shifts (
        id, user_id, shift_date, platform, start_odometer, end_odometer,
        gross_cents, tips_cents, stops_count, vehicle_id, notes, started_at, ended_at, duration_minutes,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      userId,
      parsed.shiftDate,
      normalized.platform,
      parsed.startOdometer,
      parsed.endOdometer,
      normalized.grossCents,
      normalized.tipsCents,
      stopsCount,
      vehicleId,
      notes,
      startedAt,
      endedAt,
      durationMinutes,
      now,
      now,
    );
    const createdSplits = replaceShiftSplits(db, userId, id, normalized.splits, now);
    return { vehicleId, createdSplits };
  });

  return {
    id,
    userId,
    shiftDate: parsed.shiftDate,
    platform: normalized.platform,
    startOdometer: parsed.startOdometer,
    endOdometer: parsed.endOdometer,
    grossCents: normalized.grossCents,
    tipsCents: normalized.tipsCents,
    stopsCount,
    ...(result.createdSplits.length > 0 ? { splits: result.createdSplits } : {}),
    vehicleId: result.vehicleId,
    notes,
    startedAt,
    endedAt,
    durationMinutes,
    createdAt: now,
    updatedAt: now,
  };
}

/** Lists shifts strictly scoped to `userId`, ordered newest-first. */
export function listShifts(
  db: DatabaseSync,
  userId: string,
  options: ListFilterOptions = {},
): Shift[] {
  const { whereSql, limitSql, params } = buildListFilter(
    userId,
    'shift_date',
    options,
  );

  const sql = `
    SELECT id, user_id, shift_date, platform, start_odometer, end_odometer,
           gross_cents, tips_cents, stops_count, vehicle_id, notes, started_at, ended_at, duration_minutes,
           created_at, updated_at
    FROM shifts
    WHERE ${whereSql}
    ORDER BY shift_date DESC, created_at DESC${limitSql}
  `;

  const shifts = db.prepare(sql).all(...params).map(mapShiftRow);
  return attachSplitsToShifts(db, userId, shifts);
}

/** Validates and updates a shift owned by `userId`. Returns null if not found. */
export function updateShift(
  db: DatabaseSync,
  userId: string,
  shiftId: string,
  input: NewShiftInput,
): Shift | null {
  const parsed = newShiftSchema.parse(input);
  const now = new Date().toISOString();
  const normalized = normalizeShiftSplitsInput(
    parsed.platform,
    parsed.grossCents,
    parsed.tipsCents ?? 0,
    parsed.splits,
  );
  const stopsCount = parsed.stopsCount ?? null;
  const notes = parsed.notes ?? '';
  const startedAt = parsed.startedAt ?? null;
  const endedAt = parsed.endedAt ?? null;
  const durationMinutes =
    startedAt !== null && endedAt !== null
      ? computeDurationMinutes(startedAt, endedAt)
      : null;

  return withTransaction<Shift | null>(db, () => {
    const vehicleId = assertOwnedVehicleId(db, userId, parsed.vehicleId);
    const result = db
      .prepare(
        `UPDATE shifts
         SET shift_date = ?, platform = ?, start_odometer = ?, end_odometer = ?,
             gross_cents = ?, tips_cents = ?, stops_count = ?, vehicle_id = ?, notes = ?,
             started_at = ?, ended_at = ?, duration_minutes = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      )
      .run(
        parsed.shiftDate,
        normalized.platform,
        parsed.startOdometer,
        parsed.endOdometer,
        normalized.grossCents,
        normalized.tipsCents,
        stopsCount,
        vehicleId,
        notes,
        startedAt,
        endedAt,
        durationMinutes,
        now,
        shiftId,
        userId,
      );

    if (Number(result.changes) === 0) {
      return null;
    }

    const updatedSplits = replaceShiftSplits(
      db,
      userId,
      shiftId,
      normalized.splits,
      now,
    );

    const row = db
      .prepare(
        `SELECT id, user_id, shift_date, platform, start_odometer, end_odometer,
                gross_cents, tips_cents, stops_count, vehicle_id, notes, started_at, ended_at, duration_minutes,
                created_at, updated_at
         FROM shifts
         WHERE id = ? AND user_id = ?`,
      )
      .get(shiftId, userId);
    if (!row) return null;
    const shift = mapShiftRow(row);
    return updatedSplits.length > 0 ? { ...shift, splits: updatedSplits } : shift;
  });
}

/** Deletes a shift only if it belongs to `userId`. Returns true when deleted. */
export function deleteShift(
  db: DatabaseSync,
  userId: string,
  shiftId: string,
): boolean {
  const result = db
    .prepare('DELETE FROM shifts WHERE id = ? AND user_id = ?')
    .run(shiftId, userId);
  return Number(result.changes) > 0;
}
