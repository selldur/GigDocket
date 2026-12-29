import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type {
  ExpenseHistoryPage,
  ExpenseListFilter,
  ShiftHistoryPage,
  ShiftListFilter,
} from '../types.js';
import {
  asNumber,
  asString,
  mapExpenseRow,
  mapShiftRow,
} from './rowMappers.js';
import { attachSplitsToShifts } from './shiftSplitsRepo.js';

const MAX_LIMIT = 500;
const MAX_OFFSET = 100_000;

/**
 * Escapes SQL LIKE wildcards (`\`, `%`, `_`) so user search terms match literally
 * when paired with `ESCAPE '\'`.
 */
export function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/** Lists every distinct shift platform (including split legs) logged by `userId`, sorted alphabetically. */
export function listDistinctShiftPlatforms(
  db: DatabaseSync,
  userId: string,
): string[] {
  const rows = db
    .prepare(
      `SELECT platform FROM shifts WHERE user_id = ?
       UNION
       SELECT platform FROM shift_splits WHERE user_id = ?
       ORDER BY platform COLLATE NOCASE ASC`,
    )
    .all(userId, userId);

  return rows.map((row) => asString(row.platform, 'platform'));
}

/**
 * Lists a paginated, filtered slice of shifts strictly scoped to `userId`,
 * along with aggregate totals across all matching shifts and available platforms.
 */
export function listShiftsPage(
  db: DatabaseSync,
  userId: string,
  options: ShiftListFilter = {},
): ShiftHistoryPage {
  const clauses = ['user_id = ?'];
  const whereParams: SQLInputValue[] = [userId];

  if (options.fromDate) {
    clauses.push('shift_date >= ?');
    whereParams.push(options.fromDate);
  }
  if (options.toDate) {
    clauses.push('shift_date <= ?');
    whereParams.push(options.toDate);
  }

  const trimmedPlatform = options.platform?.trim();
  if (trimmedPlatform) {
    clauses.push(
      `(LOWER(platform) = LOWER(?) OR EXISTS (
        SELECT 1 FROM shift_splits sp
        WHERE sp.shift_id = shifts.id AND sp.user_id = shifts.user_id
          AND LOWER(sp.platform) = LOWER(?)
      ))`,
    );
    whereParams.push(trimmedPlatform, trimmedPlatform);
  }

  const trimmedVehicleId = options.vehicleId?.trim();
  if (trimmedVehicleId) {
    clauses.push('vehicle_id = ?');
    whereParams.push(trimmedVehicleId);
  }

  const trimmedQuery = options.query?.trim();
  if (trimmedQuery) {
    const pattern = `%${escapeLikePattern(trimmedQuery.toLowerCase())}%`;
    clauses.push(
      `(LOWER(platform) LIKE ? ESCAPE '\\' OR LOWER(notes) LIKE ? ESCAPE '\\' OR EXISTS (
        SELECT 1 FROM shift_splits sp
        WHERE sp.shift_id = shifts.id AND sp.user_id = shifts.user_id
          AND LOWER(sp.platform) LIKE ? ESCAPE '\\'
      ))`,
    );
    whereParams.push(pattern, pattern, pattern);
  }

  const whereSql = clauses.join(' AND ');
  const totalsRow = db
    .prepare(
      `SELECT COUNT(*) AS total_count,
              COALESCE(SUM(gross_cents + tips_cents), 0) AS total_income_cents,
              COALESCE(SUM(CASE WHEN end_odometer > start_odometer THEN end_odometer - start_odometer ELSE 0 END), 0) AS total_miles
       FROM shifts
       WHERE ${whereSql}`,
    )
    .get(...whereParams);

  const totalCount = totalsRow ? asNumber(totalsRow.total_count, 'total_count') : 0;
  const totalIncomeCents = totalsRow
    ? asNumber(totalsRow.total_income_cents, 'total_income_cents')
    : 0;
  const rawMiles = totalsRow ? asNumber(totalsRow.total_miles, 'total_miles') : 0;
  const totalMiles = Math.round(rawMiles * 100) / 100;

  const { limitSql, pageParams, safeLimit, safeOffset } = buildPagination(
    options.limit,
    options.offset,
  );

  const rows = db
    .prepare(
      `SELECT id, user_id, shift_date, platform, start_odometer, end_odometer,
              gross_cents, tips_cents, stops_count, vehicle_id, notes, started_at, ended_at, duration_minutes,
              created_at, updated_at
       FROM shifts
       WHERE ${whereSql}
       ORDER BY shift_date DESC, created_at DESC, id DESC${limitSql}`,
    )
    .all(...whereParams, ...pageParams);

  const hasMore = safeLimit !== null && rows.length > safeLimit;
  const pageRows = hasMore ? rows.slice(0, safeLimit) : rows;
  const nextOffset = hasMore ? safeOffset + pageRows.length : null;
  const shifts = attachSplitsToShifts(db, userId, pageRows.map(mapShiftRow));

  return {
    shifts,
    totalCount,
    hasMore,
    nextOffset,
    filteredTotals: {
      totalIncomeCents,
      totalMiles,
    },
    availablePlatforms: listDistinctShiftPlatforms(db, userId),
  };
}

/**
 * Lists a paginated, filtered slice of expenses strictly scoped to `userId`,
 * along with aggregate totals across all matching expenses.
 */
export function listExpensesPage(
  db: DatabaseSync,
  userId: string,
  options: ExpenseListFilter = {},
): ExpenseHistoryPage {
  const clauses = ['e.user_id = ?'];
  const whereParams: SQLInputValue[] = [userId];

  if (options.fromDate) {
    clauses.push('e.expense_date >= ?');
    whereParams.push(options.fromDate);
  }
  if (options.toDate) {
    clauses.push('e.expense_date <= ?');
    whereParams.push(options.toDate);
  }
  if (options.category) {
    clauses.push('e.category = ?');
    whereParams.push(options.category);
  }

  const trimmedVehicleId = options.vehicleId?.trim();
  if (trimmedVehicleId) {
    clauses.push('e.vehicle_id = ?');
    whereParams.push(trimmedVehicleId);
  }

  const trimmedQuery = options.query?.trim();
  if (trimmedQuery) {
    const pattern = `%${escapeLikePattern(trimmedQuery.toLowerCase())}%`;
    clauses.push(
      "(LOWER(e.store) LIKE ? ESCAPE '\\' OR LOWER(e.location) LIKE ? ESCAPE '\\' OR LOWER(e.notes) LIKE ? ESCAPE '\\')",
    );
    whereParams.push(pattern, pattern, pattern);
  }

  const whereSql = clauses.join(' AND ');
  const totalsRow = db
    .prepare(
      `SELECT COUNT(*) AS total_count,
              COALESCE(SUM(e.amount_cents), 0) AS total_amount_cents
       FROM expenses e
       WHERE ${whereSql}`,
    )
    .get(...whereParams);

  const totalCount = totalsRow ? asNumber(totalsRow.total_count, 'total_count') : 0;
  const totalAmountCents = totalsRow
    ? asNumber(totalsRow.total_amount_cents, 'total_amount_cents')
    : 0;

  const { limitSql, pageParams, safeLimit, safeOffset } = buildPagination(
    options.limit,
    options.offset,
  );

  const rows = db
    .prepare(
      `SELECT e.id, e.user_id, e.expense_date, e.category, e.amount_cents,
              e.store, e.location, e.odometer, e.fuel_gallons, e.is_full_tank, e.vehicle_id, e.notes,
              e.created_at, e.updated_at,
              r.id AS receipt_id, r.mime_type AS receipt_mime_type,
              r.size_bytes AS receipt_size_bytes, r.created_at AS receipt_created_at
       FROM expenses e
       LEFT JOIN receipts r ON r.expense_id = e.id AND r.user_id = e.user_id
       WHERE ${whereSql}
       ORDER BY e.expense_date DESC, e.created_at DESC, e.id DESC${limitSql}`,
    )
    .all(...whereParams, ...pageParams);

  const hasMore = safeLimit !== null && rows.length > safeLimit;
  const pageRows = hasMore ? rows.slice(0, safeLimit) : rows;
  const nextOffset = hasMore ? safeOffset + pageRows.length : null;

  return {
    expenses: pageRows.map(mapExpenseRow),
    totalCount,
    hasMore,
    nextOffset,
    filteredTotals: {
      totalAmountCents,
    },
  };
}

function buildPagination(
  limit: number | undefined,
  offset: number | undefined,
): {
  limitSql: string;
  pageParams: SQLInputValue[];
  safeLimit: number | null;
  safeOffset: number;
} {
  const safeOffset = Math.max(0, Math.min(MAX_OFFSET, Math.floor(offset ?? 0)));
  if (limit !== undefined) {
    const safeLimit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(limit)));
    return {
      limitSql: ' LIMIT ? OFFSET ?',
      pageParams: [safeLimit + 1, safeOffset],
      safeLimit,
      safeOffset,
    };
  }
  if (safeOffset > 0) {
    return {
      limitSql: ' LIMIT -1 OFFSET ?',
      pageParams: [safeOffset],
      safeLimit: null,
      safeOffset,
    };
  }
  return {
    limitSql: '',
    pageParams: [],
    safeLimit: null,
    safeOffset,
  };
}
