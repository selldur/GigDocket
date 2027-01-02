/**
 * Import engine: shared row mapping, dry-run preview, and atomic commit.
 *
 * `mapRows` is the single place that turns parsed CSV rows + a mapping into
 * validated GigDocket inputs. Preview and commit both go through it, so what
 * the user sees in the dry run is exactly what gets written.
 */
import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from '../db/client.js';
import { createShift } from '../db/shiftsRepo.js';
import { createExpense } from '../db/expensesRepo.js';
import { EXPENSE_CATEGORIES } from '../validation.js';
import type { NewExpenseInput, NewShiftInput } from '../types.js';
import {
  EXPENSE_FIELDS,
  SHIFT_FIELDS,
  normalizeDate,
  parseMoneyToCents,
  parseNumberValue,
  type ColumnMapping,
  type ImportEntityType,
  type ParsedCsvRow,
} from './csv.js';
import { recordImportBatch, sanitizeFileName } from './batches.js';

export interface MappedRow {
  readonly rowIndex: number;
  readonly values: readonly string[];
  readonly input: NewShiftInput | NewExpenseInput;
  readonly errors: readonly string[];
  /** Stable identity for duplicate detection (date + key fields). */
  readonly duplicateKey: string;
}

export interface ImportPreviewRow {
  readonly rowIndex: number;
  readonly values: readonly string[];
  readonly errors: readonly string[];
  readonly duplicate: boolean;
  readonly duplicateReason?: string;
}

export interface ImportPreviewResult {
  readonly totalRows: number;
  readonly validCount: number;
  readonly duplicateCount: number;
  readonly errorCount: number;
  readonly rows: readonly ImportPreviewRow[];
}

export interface ImportCommitResult {
  readonly batchId: string | null;
  readonly importedCount: number;
  readonly duplicateCount: number;
  readonly errorCount: number;
  readonly errors: readonly string[];
}

const EXPENSE_CATEGORY_SET = new Set<string>(EXPENSE_CATEGORIES);

function valueFor(mapping: ColumnMapping, row: ParsedCsvRow, headers: readonly string[], field: string): string | undefined {
  const header = mapping[field];
  if (!header) return undefined;
  const index = headers.indexOf(header);
  return index >= 0 ? row.values[index] : undefined;
}

function parseBool(raw: string | undefined): boolean | null {
  if (raw === undefined) return null;
  const v = raw.trim().toLowerCase();
  if (['1', 'true', 'yes', 'y', 'full'].includes(v)) return true;
  if (['0', 'false', 'no', 'n', 'partial'].includes(v)) return false;
  return null;
}

/** Map every parsed row to a validated input, collecting per-row errors. */
export function mapRows(
  rows: readonly ParsedCsvRow[],
  headers: readonly string[],
  mapping: ColumnMapping,
  entityType: ImportEntityType,
): MappedRow[] {
  const allowed = entityType === 'shift' ? SHIFT_FIELDS : EXPENSE_FIELDS;
  return rows.map((row, rowIndex) => {
    const errors: string[] = [];
    for (const field of allowed) {
      if (mapping[field] && !headers.includes(mapping[field] as string)) {
        errors.push(`Mapped column "${mapping[field]}" is not in the file header`);
      }
    }
    if (entityType === 'shift') {
      return mapShiftRow(row, rowIndex, headers, mapping, errors);
    }
    return mapExpenseRow(row, rowIndex, headers, mapping, errors);
  });
}

function mapShiftRow(
  row: ParsedCsvRow,
  rowIndex: number,
  headers: readonly string[],
  mapping: ColumnMapping,
  errors: string[],
): MappedRow {
  const date = normalizeDate(valueFor(mapping, row, headers, 'date'));
  if (!date) errors.push('Missing or invalid date');

  const platform = valueFor(mapping, row, headers, 'platform')?.trim();
  if (!platform) errors.push('Platform is required');

  const startOdometer = parseNumberValue(valueFor(mapping, row, headers, 'startOdometer'));
  const endOdometer = parseNumberValue(valueFor(mapping, row, headers, 'endOdometer'));
  if (startOdometer === null) errors.push('Start odometer is required');
  if (endOdometer === null) errors.push('End odometer is required');
  if (startOdometer !== null && endOdometer !== null && endOdometer <= startOdometer) {
    errors.push('End odometer must be greater than start odometer');
  }

  const grossCents = parseMoneyToCents(valueFor(mapping, row, headers, 'gross'));
  if (grossCents === null || grossCents < 0) errors.push('Gross pay must be a non-negative amount');
  const tipsCents = parseMoneyToCents(valueFor(mapping, row, headers, 'tips'));
  if (tipsCents !== null && tipsCents < 0) errors.push('Tips cannot be negative');

  const stopsRaw = parseNumberValue(valueFor(mapping, row, headers, 'stops'));
  if (stopsRaw !== null && (!Number.isInteger(stopsRaw) || stopsRaw < 0)) {
    errors.push('Stops must be a whole number');
  }

  const input: NewShiftInput = {
    shiftDate: date ?? '',
    platform: platform ?? '',
    startOdometer: startOdometer ?? 0,
    endOdometer: endOdometer ?? 0,
    grossCents: grossCents ?? 0,
    ...(tipsCents !== null ? { tipsCents } : {}),
    ...(stopsRaw !== null && Number.isInteger(stopsRaw) && stopsRaw >= 0 ? { stopsCount: stopsRaw } : {}),
    notes: valueFor(mapping, row, headers, 'notes')?.trim() ?? '',
  };

  return {
    rowIndex,
    values: row.values,
    input,
    errors,
    duplicateKey: `shift|${date ?? ''}|${platform ?? ''}|${startOdometer ?? ''}|${endOdometer ?? ''}|${grossCents ?? ''}`,
  };
}

function mapExpenseRow(
  row: ParsedCsvRow,
  rowIndex: number,
  headers: readonly string[],
  mapping: ColumnMapping,
  errors: string[],
): MappedRow {
  const date = normalizeDate(valueFor(mapping, row, headers, 'date'));
  if (!date) errors.push('Missing or invalid date');

  const categoryRaw = valueFor(mapping, row, headers, 'category')
    ?.trim()
    .toLowerCase()
    .replace(/[\s\-&/]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  const category = categoryRaw && EXPENSE_CATEGORY_SET.has(categoryRaw) ? categoryRaw : undefined;
  if (!category) errors.push(`Category must be one of: ${EXPENSE_CATEGORIES.join(', ')}`);

  const amountCents = parseMoneyToCents(valueFor(mapping, row, headers, 'amount'));
  if (amountCents === null || amountCents <= 0) errors.push('Amount must be greater than zero');

  const odometer = parseNumberValue(valueFor(mapping, row, headers, 'odometer'));
  const fuelGallons = parseNumberValue(valueFor(mapping, row, headers, 'fuelGallons'));
  const isFullTank = parseBool(valueFor(mapping, row, headers, 'isFullTank'));

  if ((category === 'fuel' || category === 'maintenance') && odometer === null) {
    errors.push('Odometer reading is required for fuel and maintenance expenses');
  }
  if (category === 'fuel' && fuelGallons === null) {
    errors.push('Fuel bought (gallons) is required for fuel expenses');
  }

  const input: NewExpenseInput = {
    expenseDate: date ?? '',
    category: (category as NewExpenseInput['category']) ?? 'other',
    amountCents: amountCents ?? 0,
    store: valueFor(mapping, row, headers, 'store')?.trim() ?? '',
    location: valueFor(mapping, row, headers, 'location')?.trim() ?? '',
    ...(odometer !== null ? { odometer } : {}),
    ...(fuelGallons !== null ? { fuelGallons } : {}),
    ...(isFullTank !== null ? { isFullTank } : {}),
    notes: valueFor(mapping, row, headers, 'notes')?.trim() ?? '',
  };

  return {
    rowIndex,
    values: row.values,
    input,
    errors,
    duplicateKey: `expense|${date ?? ''}|${category ?? ''}|${amountCents ?? ''}|${input.store}`,
  };
}

/** Dry-run: validate rows and flag duplicates within the file and against the database. */
export function previewImport(
  db: DatabaseSync,
  userId: string,
  parsed: { headers: readonly string[]; rows: readonly ParsedCsvRow[] },
  mapping: ColumnMapping,
  entityType: ImportEntityType,
): ImportPreviewResult {
  const mapped = mapRows(parsed.rows, parsed.headers, mapping, entityType);
  const existing = loadExistingKeys(db, userId, entityType);
  const seenInFile = new Set<string>();
  const previewRows: ImportPreviewRow[] = [];
  let validCount = 0;
  let duplicateCount = 0;
  let errorCount = 0;

  for (const m of mapped) {
    let duplicate = false;
    let duplicateReason: string | undefined;
    if (m.errors.length === 0) {
      if (existing.has(m.duplicateKey)) {
        duplicate = true;
        duplicateReason = 'Already in HiveDocket';
      } else if (seenInFile.has(m.duplicateKey)) {
        duplicate = true;
        duplicateReason = 'Duplicate row in file';
      }
    }
    if (!duplicate) seenInFile.add(m.duplicateKey);
    if (m.errors.length > 0) errorCount += 1;
    if (duplicate) duplicateCount += 1;
    if (m.errors.length === 0 && !duplicate) validCount += 1;

    previewRows.push({
      rowIndex: m.rowIndex,
      values: m.values,
      errors: m.errors,
      duplicate,
      ...(duplicateReason ? { duplicateReason } : {}),
    });
  }

  return { totalRows: mapped.length, validCount, duplicateCount, errorCount, rows: previewRows };
}

/**
 * Atomically import every valid, non-duplicate row. Duplicates are skipped;
 * rows with validation errors are reported. A database failure rolls the
 * whole batch back so partial imports never persist.
 */
export function commitImport(
  db: DatabaseSync,
  userId: string,
  parsed: { headers: readonly string[]; rows: readonly ParsedCsvRow[] },
  mapping: ColumnMapping,
  entityType: ImportEntityType,
  fileName?: string,
): ImportCommitResult {
  const preview = previewImport(db, userId, parsed, mapping, entityType);
  const mapped = mapRows(parsed.rows, parsed.headers, mapping, entityType);
  const errors: string[] = [];
  let importedCount = 0;
  let batchId: string | null = null;
  try {
    withTransaction(db, () => {
      const createdRowIds: string[] = [];
      for (const [index, m] of mapped.entries()) {
        const previewRow = preview.rows[index];
        if (!previewRow || m.errors.length > 0 || previewRow.duplicate) continue;
        const created =
          entityType === 'shift'
            ? createShift(db, userId, m.input as NewShiftInput)
            : createExpense(db, userId, m.input as NewExpenseInput);
        createdRowIds.push(created.id);
        importedCount += 1;
      }
      batchId = recordImportBatch(db, {
        userId,
        entityType,
        fileName: sanitizeFileName(fileName),
        importedCount,
        duplicateCount: preview.duplicateCount,
        errorCount: preview.errorCount,
        columnMapping: mapping,
        createdRowIds,
      });
    });
  } catch (err) {
    // withTransaction already rolled back the whole batch.
    errors.push(err instanceof Error ? err.message : String(err));
    return { batchId: null, importedCount: 0, duplicateCount: preview.duplicateCount, errorCount: preview.errorCount, errors };
  }
  return { batchId, importedCount, duplicateCount: preview.duplicateCount, errorCount: preview.errorCount, errors: [] };
}

function loadExistingKeys(db: DatabaseSync, userId: string, entityType: ImportEntityType): Set<string> {
  const keys = new Set<string>();
  if (entityType === 'shift') {
    const rows = db
      .prepare('SELECT shift_date, platform, start_odometer, end_odometer, gross_cents FROM shifts WHERE user_id = ?')
      .all(userId) as Array<Record<string, unknown>>;
    for (const r of rows) {
      keys.add(`shift|${String(r.shift_date)}|${String(r.platform)}|${String(r.start_odometer)}|${String(r.end_odometer)}|${String(r.gross_cents)}`);
    }
  } else {
    const rows = db
      .prepare('SELECT expense_date, category, amount_cents, store FROM expenses WHERE user_id = ?')
      .all(userId) as Array<Record<string, unknown>>;
    for (const r of rows) {
      keys.add(`expense|${String(r.expense_date)}|${String(r.category)}|${String(r.amount_cents)}|${String(r.store ?? '')}`);
    }
  }
  return keys;
}
