import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { NewShiftInput, Shift } from '../types.js';
import { computeDurationMinutes, newShiftSchema } from '../validation.js';
import {
  buildListFilter,
  mapShiftRow,
  type ListFilterOptions,
} from './rowMappers.js';

/** Validates and inserts a shift owned by `userId`. */
export function createShift(
  db: DatabaseSync,
  userId: string,
  input: NewShiftInput,
): Shift {
  const parsed = newShiftSchema.parse(input);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const tipsCents = parsed.tipsCents ?? 0;
  const notes = parsed.notes ?? '';
  const startedAt = parsed.startedAt ?? null;
  const endedAt = parsed.endedAt ?? null;
  const durationMinutes =
    startedAt !== null && endedAt !== null
      ? computeDurationMinutes(startedAt, endedAt)
      : null;

  db.prepare(
    `INSERT INTO shifts (
      id, user_id, shift_date, platform, start_odometer, end_odometer,
      gross_cents, tips_cents, notes, started_at, ended_at, duration_minutes,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId,
    parsed.shiftDate,
    parsed.platform,
    parsed.startOdometer,
    parsed.endOdometer,
    parsed.grossCents,
    tipsCents,
    notes,
    startedAt,
    endedAt,
    durationMinutes,
    now,
    now,
  );

  return {
    id,
    userId,
    shiftDate: parsed.shiftDate,
    platform: parsed.platform,
    startOdometer: parsed.startOdometer,
    endOdometer: parsed.endOdometer,
    grossCents: parsed.grossCents,
    tipsCents,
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
           gross_cents, tips_cents, notes, started_at, ended_at, duration_minutes,
           created_at, updated_at
    FROM shifts
    WHERE ${whereSql}
    ORDER BY shift_date DESC, created_at DESC${limitSql}
  `;

  return db.prepare(sql).all(...params).map(mapShiftRow);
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
  const tipsCents = parsed.tipsCents ?? 0;
  const notes = parsed.notes ?? '';
  const startedAt = parsed.startedAt ?? null;
  const endedAt = parsed.endedAt ?? null;
  const durationMinutes =
    startedAt !== null && endedAt !== null
      ? computeDurationMinutes(startedAt, endedAt)
      : null;

  const result = db
    .prepare(
      `UPDATE shifts
       SET shift_date = ?, platform = ?, start_odometer = ?, end_odometer = ?,
           gross_cents = ?, tips_cents = ?, notes = ?,
           started_at = ?, ended_at = ?, duration_minutes = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    )
    .run(
      parsed.shiftDate,
      parsed.platform,
      parsed.startOdometer,
      parsed.endOdometer,
      parsed.grossCents,
      tipsCents,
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

  const row = db
    .prepare(
      `SELECT id, user_id, shift_date, platform, start_odometer, end_odometer,
              gross_cents, tips_cents, notes, started_at, ended_at, duration_minutes,
              created_at, updated_at
       FROM shifts
       WHERE id = ? AND user_id = ?`,
    )
    .get(shiftId, userId);
  return row ? mapShiftRow(row) : null;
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
