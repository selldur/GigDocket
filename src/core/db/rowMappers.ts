import type { SQLInputValue } from 'node:sqlite';
import type {
  ActiveShift,
  Expense,
  ExpenseCategory,
  ExpenseWithReceiptStorage,
  ReceiptMetadata,
  ReceiptMimeType,
  ReceiptRecord,
  Shift,
} from '../types.js';
import { EXPENSE_CATEGORIES } from '../validation.js';

/** Optional date-range and limit filters for listing shifts or expenses. */
export interface ListFilterOptions {
  readonly fromDate?: string;
  readonly toDate?: string;
  readonly limit?: number;
}

const VALID_EXPENSE_CATEGORIES = new Set<string>(EXPENSE_CATEGORIES);
const VALID_RECEIPT_MIME_TYPES = new Set<string>([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

/** Asserts that a SQLite column value is a string. */
export function asString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new Error(`Invalid SQLite column "${field}": expected string`);
  }
  return value;
}

/** Asserts that a SQLite column value is a finite number. */
export function asNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Invalid SQLite column "${field}": expected finite number`);
  }
  return value;
}

/** Asserts that a SQLite column value is a string, null, or undefined. */
export function asNullableString(value: unknown, field: string): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return asString(value, field);
}

/** Asserts that a SQLite column value is a finite number, null, or undefined. */
export function asNullableNumber(value: unknown, field: string): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  return asNumber(value, field);
}

/** Asserts that a SQLite column value is 0, 1, null, or undefined. */
export function asNullableBoolean(value: unknown, field: string): boolean | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (value === 0 || value === 1) {
    return value === 1;
  }
  throw new Error(`Invalid SQLite column "${field}": expected 0, 1, or null`);
}

/** Validates and narrows a SQLite category column value. */
export function asExpenseCategory(value: unknown): ExpenseCategory {
  const str = asString(value, 'category');
  if (!VALID_EXPENSE_CATEGORIES.has(str)) {
    throw new Error(`Invalid SQLite expense category: ${str}`);
  }
  return str as ExpenseCategory;
}

/** Validates and narrows a SQLite receipt MIME type column value. */
export function asReceiptMimeType(value: unknown): ReceiptMimeType {
  const str = asString(value, 'mime_type');
  if (!VALID_RECEIPT_MIME_TYPES.has(str)) {
    throw new Error(`Invalid SQLite receipt mime_type: ${str}`);
  }
  return str as ReceiptMimeType;
}

/** Maps a SQLite `shifts` row into a domain `Shift`. */
export function mapShiftRow(row: Record<string, unknown>): Shift {
  const rawStops = asNullableNumber(row.stops_count, 'stops_count');
  return {
    id: asString(row.id, 'id'),
    userId: asString(row.user_id, 'user_id'),
    shiftDate: asString(row.shift_date, 'shift_date'),
    platform: asString(row.platform, 'platform'),
    startOdometer: asNumber(row.start_odometer, 'start_odometer'),
    endOdometer: asNumber(row.end_odometer, 'end_odometer'),
    grossCents: asNumber(row.gross_cents, 'gross_cents'),
    tipsCents: asNumber(row.tips_cents, 'tips_cents'),
    stopsCount: rawStops === null ? null : Math.round(rawStops),
    vehicleId: asNullableString(row.vehicle_id, 'vehicle_id'),
    notes: asString(row.notes, 'notes'),
    startedAt: asNullableString(row.started_at, 'started_at'),
    endedAt: asNullableString(row.ended_at, 'ended_at'),
    durationMinutes: asNullableNumber(row.duration_minutes, 'duration_minutes'),
    createdAt: asString(row.created_at, 'created_at'),
    updatedAt: asString(row.updated_at, 'updated_at'),
  };
}

/** Maps a SQLite `active_shifts` row into a domain `ActiveShift`. */
export function mapActiveShiftRow(row: Record<string, unknown>): ActiveShift {
  const rawStops = asNullableNumber(row.stops_count, 'stops_count');
  return {
    id: asString(row.id, 'id'),
    userId: asString(row.user_id, 'user_id'),
    startOdometer: asNullableNumber(row.start_odometer, 'start_odometer'),
    stopsCount: rawStops === null ? null : Math.round(rawStops),
    vehicleId: asNullableString(row.vehicle_id, 'vehicle_id'),
    startedAt: asString(row.started_at, 'started_at'),
    notes: asString(row.notes, 'notes'),
    createdAt: asString(row.created_at, 'created_at'),
    updatedAt: asString(row.updated_at, 'updated_at'),
  };
}

/** Maps a SQLite `receipts` row into a domain `ReceiptRecord`. */
export function mapReceiptRow(row: Record<string, unknown>): ReceiptRecord {
  return {
    id: asString(row.id, 'id'),
    expenseId: asString(row.expense_id, 'expense_id'),
    userId: asString(row.user_id, 'user_id'),
    mimeType: asReceiptMimeType(row.mime_type),
    sizeBytes: asNumber(row.size_bytes, 'size_bytes'),
    storageKey: asString(row.storage_key, 'storage_key'),
    createdAt: asString(row.created_at, 'created_at'),
  };
}

/** Maps a SQLite `expenses` row (with optional joined receipt columns) into a domain `Expense`. */
export function mapExpenseRow(row: Record<string, unknown>): Expense {
  const receiptId = asNullableString(row.receipt_id, 'receipt_id');
  const receipt: ReceiptMetadata | null = receiptId
    ? {
        id: receiptId,
        mimeType: asReceiptMimeType(row.receipt_mime_type),
        sizeBytes: asNumber(row.receipt_size_bytes, 'receipt_size_bytes'),
        createdAt: asString(row.receipt_created_at, 'receipt_created_at'),
      }
    : null;

  return {
    id: asString(row.id, 'id'),
    userId: asString(row.user_id, 'user_id'),
    expenseDate: asString(row.expense_date, 'expense_date'),
    category: asExpenseCategory(row.category),
    amountCents: asNumber(row.amount_cents, 'amount_cents'),
    store: asString(row.store, 'store'),
    location: asString(row.location, 'location'),
    odometer: asNullableNumber(row.odometer, 'odometer'),
    fuelGallons: asNullableNumber(row.fuel_gallons, 'fuel_gallons'),
    isFullTank: asNullableBoolean(row.is_full_tank, 'is_full_tank'),
    vehicleId: asNullableString(row.vehicle_id, 'vehicle_id'),
    notes: asString(row.notes, 'notes'),
    receipt,
    createdAt: asString(row.created_at, 'created_at'),
    updatedAt: asString(row.updated_at, 'updated_at'),
  };
}

/** Maps a SQLite joined expense+receipt row including internal `receipt_storage_key`. */
export function mapExpenseWithStorageRow(
  row: Record<string, unknown>,
): ExpenseWithReceiptStorage {
  return {
    ...mapExpenseRow(row),
    receiptStorageKey: asNullableString(
      row.receipt_storage_key,
      'receipt_storage_key',
    ),
  };
}

/** Builds parameterized SQL WHERE and LIMIT fragments scoped to `userId`. */
export function buildListFilter(
  userId: string,
  dateColumn: 'shift_date' | 'expense_date',
  options: ListFilterOptions,
  tableAlias?: string,
): { whereSql: string; limitSql: string; params: SQLInputValue[] } {
  const prefix = tableAlias ? `${tableAlias}.` : '';
  const clauses = [`${prefix}user_id = ?`];
  const params: SQLInputValue[] = [userId];

  if (options.fromDate) {
    clauses.push(`${prefix}${dateColumn} >= ?`);
    params.push(options.fromDate);
  }
  if (options.toDate) {
    clauses.push(`${prefix}${dateColumn} <= ?`);
    params.push(options.toDate);
  }

  let limitSql = '';
  if (options.limit !== undefined) {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(options.limit)));
    limitSql = ' LIMIT ?';
    params.push(safeLimit);
  }

  return {
    whereSql: clauses.join(' AND '),
    limitSql,
    params,
  };
}
