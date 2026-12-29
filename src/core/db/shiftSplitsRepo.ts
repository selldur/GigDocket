import crypto from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { Shift, ShiftSplit, ShiftSplitInput } from '../types.js';
import { asNumber, asString } from './rowMappers.js';

const MAX_PLATFORM_LABEL_LENGTH = 64;

/** Normalized pay totals, combined platform label, and optional split legs for a shift. */
export interface NormalizedShiftPay {
  readonly platform: string;
  readonly grossCents: number;
  readonly tipsCents: number;
  readonly splits: readonly NormalizedSplitLeg[];
}

/** Normalized split leg ready for SQLite insertion. */
export interface NormalizedSplitLeg {
  readonly platform: string;
  readonly grossCents: number;
  readonly tipsCents: number;
  readonly sortOrder: number;
}

/**
 * Normalizes single-app vs. multi-app shift pay inputs.
 * When `splits` contains 2 or more entries, shift totals equal the exact sum of
 * legs and the platform label combines unique names with ` + `.
 * When omitted or fewer than 2 entries, zero split rows are persisted.
 */
export function normalizeShiftSplitsInput(
  platform: string,
  grossCents: number,
  tipsCents: number,
  splits: readonly ShiftSplitInput[] | undefined,
): NormalizedShiftPay {
  if (!splits || splits.length < 2) {
    return {
      platform: platform.trim(),
      grossCents,
      tipsCents,
      splits: [],
    };
  }

  let totalGross = 0;
  let totalTips = 0;
  const seenLower = new Set<string>();
  const uniqueNames: string[] = [];
  const normalizedLegs: NormalizedSplitLeg[] = [];

  for (let i = 0; i < splits.length; i += 1) {
    const leg = splits[i];
    if (!leg) continue;
    const trimmedPlatform = leg.platform.trim();
    const legTips = leg.tipsCents ?? 0;
    totalGross += leg.grossCents;
    totalTips += legTips;

    const key = trimmedPlatform.toLowerCase();
    if (!seenLower.has(key)) {
      seenLower.add(key);
      uniqueNames.push(trimmedPlatform);
    }

    normalizedLegs.push({
      platform: trimmedPlatform,
      grossCents: leg.grossCents,
      tipsCents: legTips,
      sortOrder: i,
    });
  }

  const combined = uniqueNames.join(' + ').slice(0, MAX_PLATFORM_LABEL_LENGTH);
  return {
    platform: combined || platform.trim(),
    grossCents: totalGross,
    tipsCents: totalTips,
    splits: normalizedLegs,
  };
}

/**
 * Replaces all split rows for `(shiftId, userId)` inside an active transaction.
 * Returns the materialized `ShiftSplit[]` records in display order.
 */
export function replaceShiftSplits(
  db: DatabaseSync,
  userId: string,
  shiftId: string,
  splits: readonly NormalizedSplitLeg[],
  now: string,
): ShiftSplit[] {
  db.prepare('DELETE FROM shift_splits WHERE shift_id = ? AND user_id = ?').run(
    shiftId,
    userId,
  );

  if (splits.length === 0) {
    return [];
  }

  const insertStmt = db.prepare(
    `INSERT INTO shift_splits (
      id, shift_id, user_id, platform, gross_cents, tips_cents, sort_order, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const created: ShiftSplit[] = [];
  for (const leg of splits) {
    const id = crypto.randomUUID();
    insertStmt.run(
      id,
      shiftId,
      userId,
      leg.platform,
      leg.grossCents,
      leg.tipsCents,
      leg.sortOrder,
      now,
    );
    created.push({
      id,
      platform: leg.platform,
      grossCents: leg.grossCents,
      tipsCents: leg.tipsCents,
      sortOrder: leg.sortOrder,
    });
  }
  return created;
}

/** Batch-loads split legs for a set of shifts in one SQL query (zero N+1). */
export function loadSplitsByShiftIds(
  db: DatabaseSync,
  userId: string,
  shiftIds: readonly string[],
): Map<string, ShiftSplit[]> {
  const byShift = new Map<string, ShiftSplit[]>();
  if (shiftIds.length === 0) {
    return byShift;
  }

  const placeholders = shiftIds.map(() => '?').join(', ');
  const params: SQLInputValue[] = [userId, ...shiftIds];
  const rows = db
    .prepare(
      `SELECT id, shift_id, platform, gross_cents, tips_cents, sort_order
       FROM shift_splits
       WHERE user_id = ? AND shift_id IN (${placeholders})
       ORDER BY shift_id ASC, sort_order ASC, created_at ASC`,
    )
    .all(...params);

  for (const row of rows) {
    const shiftId = asString(row.shift_id, 'shift_id');
    const split: ShiftSplit = {
      id: asString(row.id, 'id'),
      platform: asString(row.platform, 'platform'),
      grossCents: asNumber(row.gross_cents, 'gross_cents'),
      tipsCents: asNumber(row.tips_cents, 'tips_cents'),
      sortOrder: asNumber(row.sort_order, 'sort_order'),
    };
    const bucket = byShift.get(shiftId);
    if (bucket) {
      bucket.push(split);
    } else {
      byShift.set(shiftId, [split]);
    }
  }

  return byShift;
}

/** Attaches loaded split arrays onto shifts that have multi-app legs. */
export function attachSplitsToShifts(
  db: DatabaseSync,
  userId: string,
  shifts: Shift[],
): Shift[] {
  if (shifts.length === 0) {
    return shifts;
  }
  const splitsMap = loadSplitsByShiftIds(
    db,
    userId,
    shifts.map((shift) => shift.id),
  );
  if (splitsMap.size === 0) {
    return shifts;
  }
  return shifts.map((shift) => {
    const splits = splitsMap.get(shift.id);
    return splits && splits.length > 0 ? { ...shift, splits } : shift;
  });
}
