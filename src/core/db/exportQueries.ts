import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { ExpenseWithReceiptStorage } from '../types.js';
import {
  mapExpenseWithStorageRow,
  type ListFilterOptions,
} from './rowMappers.js';

/**
 * Returns distinct 4-digit calendar years present in a user's shifts or expenses,
 * sorted newest-first.
 */
export function listAvailableTaxYears(
  db: DatabaseSync,
  userId: string,
): number[] {
  const rows = db
    .prepare(
      `SELECT CAST(substr(shift_date, 1, 4) AS INTEGER) AS year
       FROM shifts
       WHERE user_id = ?
       UNION
       SELECT CAST(substr(expense_date, 1, 4) AS INTEGER) AS year
       FROM expenses
       WHERE user_id = ?
       ORDER BY year DESC`,
    )
    .all(userId, userId);

  const years: number[] = [];
  for (const row of rows) {
    const raw = (row as { year?: unknown }).year;
    if (
      typeof raw === 'number' &&
      Number.isInteger(raw) &&
      raw >= 2000 &&
      raw <= 2100
    ) {
      years.push(raw);
    }
  }
  return years;
}

/**
 * Lists expenses strictly scoped to `userId` joined with receipt metadata and
 * internal `storage_key` in a single query, ordered chronologically for exports.
 */
export function listExpensesWithReceiptStorage(
  db: DatabaseSync,
  userId: string,
  options: ListFilterOptions = {},
): ExpenseWithReceiptStorage[] {
  const clauses = ['e.user_id = ?'];
  const params: SQLInputValue[] = [userId];

  if (options.fromDate) {
    clauses.push('e.expense_date >= ?');
    params.push(options.fromDate);
  }
  if (options.toDate) {
    clauses.push('e.expense_date <= ?');
    params.push(options.toDate);
  }

  let limitSql = '';
  if (options.limit !== undefined) {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(options.limit)));
    limitSql = ' LIMIT ?';
    params.push(safeLimit);
  }

  const sql = `
    SELECT e.id, e.user_id, e.expense_date, e.category, e.amount_cents,
           e.store, e.location, e.odometer, e.fuel_gallons, e.is_full_tank, e.notes,
           e.created_at, e.updated_at,
           r.id AS receipt_id, r.mime_type AS receipt_mime_type,
           r.size_bytes AS receipt_size_bytes, r.created_at AS receipt_created_at,
           r.storage_key AS receipt_storage_key
    FROM expenses e
    LEFT JOIN receipts r ON r.expense_id = e.id AND r.user_id = e.user_id
    WHERE ${clauses.join(' AND ')}
    ORDER BY e.expense_date ASC, e.created_at ASC${limitSql}
  `;

  return db.prepare(sql).all(...params).map(mapExpenseWithStorageRow);
}
