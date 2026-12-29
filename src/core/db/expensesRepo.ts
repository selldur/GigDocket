import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Expense, NewExpenseInput } from '../types.js';
import { newExpenseSchema } from '../validation.js';
import { withTransaction } from './client.js';
import {
  buildListFilter,
  mapExpenseRow,
  type ListFilterOptions,
} from './rowMappers.js';
import { assertOwnedVehicleId } from './vehiclesRepo.js';

/** Validates and inserts an expense owned by `userId`. */
export function createExpense(
  db: DatabaseSync,
  userId: string,
  input: NewExpenseInput,
): Expense {
  const parsed = newExpenseSchema.parse(input);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const store = parsed.store ?? '';
  const location = parsed.location ?? '';
  const odometer =
    parsed.category === 'non_car' ? null : (parsed.odometer ?? null);
  const fuelGallons =
    parsed.category === 'fuel' ? (parsed.fuelGallons ?? null) : null;
  const isFullTank =
    parsed.category === 'fuel' ? parsed.isFullTank !== false : null;
  const isFullTankDb = isFullTank === null ? null : isFullTank ? 1 : 0;
  const notes = parsed.notes ?? '';
  const vehicleId = assertOwnedVehicleId(db, userId, parsed.vehicleId);

  db.prepare(
    `INSERT INTO expenses (
      id, user_id, expense_date, category, amount_cents, store, location,
      odometer, fuel_gallons, is_full_tank, vehicle_id, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId,
    parsed.expenseDate,
    parsed.category,
    parsed.amountCents,
    store,
    location,
    odometer,
    fuelGallons,
    isFullTankDb,
    vehicleId,
    notes,
    now,
    now,
  );

  return {
    id,
    userId,
    expenseDate: parsed.expenseDate,
    category: parsed.category,
    amountCents: parsed.amountCents,
    store,
    location,
    odometer,
    fuelGallons,
    isFullTank,
    vehicleId,
    notes,
    receipt: null,
    createdAt: now,
    updatedAt: now,
  };
}

/** Lists expenses strictly scoped to `userId`, ordered newest-first. */
export function listExpenses(
  db: DatabaseSync,
  userId: string,
  options: ListFilterOptions = {},
): Expense[] {
  const { whereSql, limitSql, params } = buildListFilter(
    userId,
    'expense_date',
    options,
    'e',
  );

  const sql = `
    SELECT e.id, e.user_id, e.expense_date, e.category, e.amount_cents,
           e.store, e.location, e.odometer, e.fuel_gallons, e.is_full_tank, e.vehicle_id, e.notes,
           e.created_at, e.updated_at,
           r.id AS receipt_id, r.mime_type AS receipt_mime_type,
           r.size_bytes AS receipt_size_bytes, r.created_at AS receipt_created_at
    FROM expenses e
    LEFT JOIN receipts r ON r.expense_id = e.id AND r.user_id = e.user_id
    WHERE ${whereSql}
    ORDER BY e.expense_date DESC, e.created_at DESC${limitSql}
  `;

  return db.prepare(sql).all(...params).map(mapExpenseRow);
}

/** Returns a single expense owned by `userId` with receipt metadata, or null if not found. */
export function getExpenseById(
  db: DatabaseSync,
  userId: string,
  expenseId: string,
): Expense | null {
  const row = db
    .prepare(
      `SELECT e.id, e.user_id, e.expense_date, e.category, e.amount_cents,
              e.store, e.location, e.odometer, e.fuel_gallons, e.is_full_tank, e.vehicle_id, e.notes,
              e.created_at, e.updated_at,
              r.id AS receipt_id, r.mime_type AS receipt_mime_type,
              r.size_bytes AS receipt_size_bytes, r.created_at AS receipt_created_at
       FROM expenses e
       LEFT JOIN receipts r ON r.expense_id = e.id AND r.user_id = e.user_id
       WHERE e.id = ? AND e.user_id = ?`,
    )
    .get(expenseId, userId);
  return row ? mapExpenseRow(row) : null;
}

/** Validates and updates an expense owned by `userId`. Returns null if not found. */
export function updateExpense(
  db: DatabaseSync,
  userId: string,
  expenseId: string,
  input: NewExpenseInput,
): Expense | null {
  const parsed = newExpenseSchema.parse(input);
  const now = new Date().toISOString();
  const store = parsed.store ?? '';
  const location = parsed.location ?? '';
  const odometer =
    parsed.category === 'non_car' ? null : (parsed.odometer ?? null);
  const fuelGallons =
    parsed.category === 'fuel' ? (parsed.fuelGallons ?? null) : null;
  const isFullTank =
    parsed.category === 'fuel' ? parsed.isFullTank !== false : null;
  const isFullTankDb = isFullTank === null ? null : isFullTank ? 1 : 0;
  const notes = parsed.notes ?? '';
  const vehicleId = assertOwnedVehicleId(db, userId, parsed.vehicleId);

  const result = db
    .prepare(
      `UPDATE expenses
       SET expense_date = ?, category = ?, amount_cents = ?, store = ?, location = ?,
           odometer = ?, fuel_gallons = ?, is_full_tank = ?, vehicle_id = ?, notes = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    )
    .run(
      parsed.expenseDate,
      parsed.category,
      parsed.amountCents,
      store,
      location,
      odometer,
      fuelGallons,
      isFullTankDb,
      vehicleId,
      notes,
      now,
      expenseId,
      userId,
    );

  if (Number(result.changes) === 0) {
    return null;
  }

  return getExpenseById(db, userId, expenseId);
}

/** Deletes an expense only if it belongs to `userId`. Returns true when deleted. */
export function deleteExpense(
  db: DatabaseSync,
  userId: string,
  expenseId: string,
): boolean {
  const result = db
    .prepare('DELETE FROM expenses WHERE id = ? AND user_id = ?')
    .run(expenseId, userId);
  return Number(result.changes) > 0;
}

/**
 * Atomically deletes an expense owned by `userId` and returns any attached
 * receipt `storageKey` so the caller can remove the file from disk.
 */
export function deleteExpenseWithReceipt(
  db: DatabaseSync,
  userId: string,
  expenseId: string,
): { deleted: boolean; storageKey: string | null } {
  return withTransaction(db, () => {
    const receiptRow = db
      .prepare('SELECT storage_key FROM receipts WHERE expense_id = ? AND user_id = ?')
      .get(expenseId, userId) as { storage_key?: unknown } | undefined;

    const result = db
      .prepare('DELETE FROM expenses WHERE id = ? AND user_id = ?')
      .run(expenseId, userId);
    const deleted = Number(result.changes) > 0;
    const storageKey =
      deleted && receiptRow && typeof receiptRow.storage_key === 'string'
        ? receiptRow.storage_key
        : null;

    return { deleted, storageKey };
  });
}
