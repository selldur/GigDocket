import type { DatabaseSync } from 'node:sqlite';
import type { Expense } from '../types.js';
import { mapExpenseRow } from './rowMappers.js';

/**
 * Fetches the latest valid full-tank fuel expense strictly before `fromDate`,
 * plus any valid partial fuel expenses after it and before `fromDate`,
 * ordered chronologically so period MPG can bridge period boundaries.
 */
export function listFuelAnchorChainBefore(
  db: DatabaseSync,
  userId: string,
  fromDate: string,
): Expense[] {
  const anchorRow = db
    .prepare(
      `SELECT id, user_id, expense_date, category, amount_cents,
              store, location, odometer, fuel_gallons, is_full_tank,
              notes, created_at, updated_at
       FROM expenses
       WHERE user_id = ?
         AND category = 'fuel'
         AND expense_date < ?
         AND odometer IS NOT NULL
         AND fuel_gallons IS NOT NULL
         AND fuel_gallons > 0
         AND (is_full_tank = 1 OR is_full_tank IS NULL)
       ORDER BY expense_date DESC, odometer DESC, created_at DESC, id DESC
       LIMIT 1`,
    )
    .get(userId, fromDate);

  if (!anchorRow) {
    return [];
  }

  const anchor = mapExpenseRow(anchorRow);
  const anchorOdometer = anchor.odometer;
  if (anchorOdometer === null) {
    return [];
  }

  const partialRows = db
    .prepare(
      `SELECT id, user_id, expense_date, category, amount_cents,
              store, location, odometer, fuel_gallons, is_full_tank,
              notes, created_at, updated_at
       FROM expenses
       WHERE user_id = ?
         AND category = 'fuel'
         AND expense_date < ?
         AND odometer IS NOT NULL
         AND fuel_gallons IS NOT NULL
         AND fuel_gallons > 0
         AND is_full_tank = 0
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
      anchor.expenseDate,
      anchor.expenseDate,
      anchorOdometer,
      anchor.expenseDate,
      anchorOdometer,
      anchor.createdAt,
    );

  return [anchor, ...partialRows.map(mapExpenseRow)];
}
