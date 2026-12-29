import type { DatabaseSync } from 'node:sqlite';
import type { Expense } from '../types.js';
import { asNullableString, mapExpenseRow } from './rowMappers.js';

/**
 * Fetches the latest valid full-tank fuel expense strictly before `fromDate`,
 * plus any valid partial fuel expenses after it and before `fromDate`,
 * computed independently per distinct `vehicle_id` (treating `NULL` as its own group).
 * Ordered chronologically so period MPG can bridge period boundaries per vehicle.
 */
export function listFuelAnchorChainBefore(
  db: DatabaseSync,
  userId: string,
  fromDate: string,
): Expense[] {
  const vehicleRows = db
    .prepare(
      `SELECT DISTINCT vehicle_id
       FROM expenses
       WHERE user_id = ?
         AND category = 'fuel'
         AND expense_date < ?
         AND odometer IS NOT NULL
         AND fuel_gallons IS NOT NULL
         AND fuel_gallons > 0
         AND (is_full_tank = 1 OR is_full_tank IS NULL)`,
    )
    .all(userId, fromDate);

  if (vehicleRows.length === 0) {
    return [];
  }

  const collected: Expense[] = [];

  for (const vRow of vehicleRows) {
    const vehicleId = asNullableString(vRow.vehicle_id, 'vehicle_id');
    const vehicleClause = vehicleId === null ? 'vehicle_id IS NULL' : 'vehicle_id = ?';
    const vehicleParams = vehicleId === null ? [] : [vehicleId];

    const anchorRow = db
      .prepare(
        `SELECT id, user_id, expense_date, category, amount_cents,
                store, location, odometer, fuel_gallons, is_full_tank, vehicle_id,
                notes, created_at, updated_at
         FROM expenses
         WHERE user_id = ?
           AND category = 'fuel'
           AND expense_date < ?
           AND odometer IS NOT NULL
           AND fuel_gallons IS NOT NULL
           AND fuel_gallons > 0
           AND (is_full_tank = 1 OR is_full_tank IS NULL)
           AND ${vehicleClause}
         ORDER BY expense_date DESC, odometer DESC, created_at DESC, id DESC
         LIMIT 1`,
      )
      .get(userId, fromDate, ...vehicleParams);

    if (!anchorRow) {
      continue;
    }

    const anchor = mapExpenseRow(anchorRow);
    const anchorOdometer = anchor.odometer;
    if (anchorOdometer === null) {
      continue;
    }

    collected.push(anchor);

    const partialRows = db
      .prepare(
        `SELECT id, user_id, expense_date, category, amount_cents,
                store, location, odometer, fuel_gallons, is_full_tank, vehicle_id,
                notes, created_at, updated_at
         FROM expenses
         WHERE user_id = ?
           AND category = 'fuel'
           AND expense_date < ?
           AND odometer IS NOT NULL
           AND fuel_gallons IS NOT NULL
           AND fuel_gallons > 0
           AND is_full_tank = 0
           AND ${vehicleClause}
           AND (
             expense_date > ?
             OR (expense_date = ? AND odometer > ?)
             OR (expense_date = ? AND odometer = ? AND created_at > ?)
           )
         ORDER BY expense_date ASC, odometer ASC, created_at ASC, id ASC`,
      )
      .all(
        userId,
        fromDate,
        ...vehicleParams,
        anchor.expenseDate,
        anchor.expenseDate,
        anchorOdometer,
        anchor.expenseDate,
        anchorOdometer,
        anchor.createdAt,
      );

    for (const row of partialRows) {
      collected.push(mapExpenseRow(row));
    }
  }

  collected.sort(
    (a, b) =>
      a.expenseDate.localeCompare(b.expenseDate) ||
      (a.odometer ?? 0) - (b.odometer ?? 0) ||
      a.createdAt.localeCompare(b.createdAt) ||
      a.id.localeCompare(b.id),
  );

  return collected;
}
