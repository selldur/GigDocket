/**
 * Import engine: shared row mapping, dry-run preview, and atomic commit.
 *
 * `mapRows` is the single place that turns parsed CSV rows + a mapping (plus
 * optional defaults and row overrides) into validated HiveDocket inputs.
 * Preview and commit both go through it, so what the user sees in the dry run
 * is exactly what gets written.
 */
import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from '../db/client.js';
import { createShift } from '../db/shiftsRepo.js';
import { createExpense } from '../db/expensesRepo.js';
import { listVehicles } from '../db/vehiclesRepo.js';
import type { NewExpenseInput, NewShiftInput } from '../types.js';
import type { ColumnMapping, ImportEntityType, ParsedCsvRow } from './csv.js';
import { recordImportBatch, sanitizeFileName } from './batches.js';
import {
  buildVehicleLookup,
  countMissingFields,
  mapRows,
  type ImportDefaults,
  type ImportMissingCounts,
  type ImportRowOverrides,
  type MappedRow,
} from './rowMapper.js';

export {
  mapRows,
  type ImportDefaults,
  type ImportMissingCounts,
  type ImportRowOverrides,
  type MappedRow,
};

/** Optional interactive review overrides shared by preview and commit. */
export interface ImportOptions {
  readonly defaults?: ImportDefaults;
  readonly rowOverrides?: ImportRowOverrides;
  readonly excludedRowIndexes?: readonly number[];
}

export interface ImportPreviewRow {
  readonly rowIndex: number;
  readonly values: readonly string[];
  readonly effectiveValues: Readonly<Record<string, string>>;
  readonly defaultedFields: readonly string[];
  readonly resolvedVehicleId: string | null;
  readonly errors: readonly string[];
  readonly fieldErrors: Readonly<Record<string, readonly string[]>>;
  readonly duplicate: boolean;
  readonly duplicateReason?: string;
  readonly excluded: boolean;
}

export interface ImportPreviewResult {
  readonly totalRows: number;
  readonly validCount: number;
  readonly duplicateCount: number;
  readonly errorCount: number;
  readonly excludedCount: number;
  readonly missingCounts: ImportMissingCounts;
  readonly rows: readonly ImportPreviewRow[];
}

export interface ImportCommitResult {
  readonly batchId: string | null;
  readonly importedCount: number;
  readonly duplicateCount: number;
  readonly errorCount: number;
  readonly excludedCount: number;
  readonly errors: readonly string[];
}

/** Dry-run: validate rows and flag duplicates within the file and against the database. */
export function previewImport(
  db: DatabaseSync,
  userId: string,
  parsed: { headers: readonly string[]; rows: readonly ParsedCsvRow[] },
  mapping: ColumnMapping,
  entityType: ImportEntityType,
  options: ImportOptions = {},
): ImportPreviewResult {
  const vehicleLookup = buildVehicleLookup(
    listVehicles(db, userId, { includeArchived: true }),
  );
  const mapped = mapRows(parsed.rows, parsed.headers, mapping, entityType, {
    defaults: options.defaults,
    rowOverrides: options.rowOverrides,
    vehicleLookup,
  });
  const missingCounts = countMissingFields(
    parsed.rows,
    parsed.headers,
    mapping,
    entityType,
    options.rowOverrides,
  );
  const existing = loadExistingKeys(db, userId, entityType);
  const excludedSet = new Set<number>(options.excludedRowIndexes ?? []);
  const seenInFile = new Set<string>();
  const previewRows: ImportPreviewRow[] = [];
  let validCount = 0;
  let duplicateCount = 0;
  let errorCount = 0;
  let excludedCount = 0;

  for (const m of mapped) {
    const excluded = excludedSet.has(m.rowIndex);
    let duplicate = false;
    let duplicateReason: string | undefined;

    if (excluded) {
      excludedCount += 1;
    } else if (m.errors.length > 0) {
      errorCount += 1;
    } else if (existing.has(m.duplicateKey)) {
      duplicate = true;
      duplicateReason = 'Already in HiveDocket';
      duplicateCount += 1;
    } else if (seenInFile.has(m.duplicateKey)) {
      duplicate = true;
      duplicateReason = 'Duplicate row in file';
      duplicateCount += 1;
    } else {
      seenInFile.add(m.duplicateKey);
      validCount += 1;
    }

    previewRows.push({
      rowIndex: m.rowIndex,
      values: m.values,
      effectiveValues: m.effectiveValues,
      defaultedFields: m.defaultedFields,
      resolvedVehicleId: m.resolvedVehicleId,
      errors: m.errors,
      fieldErrors: m.fieldErrors,
      duplicate,
      ...(duplicateReason ? { duplicateReason } : {}),
      excluded,
    });
  }

  return {
    totalRows: mapped.length,
    validCount,
    duplicateCount,
    errorCount,
    excludedCount,
    missingCounts,
    rows: previewRows,
  };
}

/**
 * Atomically import every included, valid, non-duplicate row. Excluded rows
 * and duplicates are skipped; rows with validation errors are reported. A
 * database failure rolls the whole batch back so partial imports never persist.
 */
export function commitImport(
  db: DatabaseSync,
  userId: string,
  parsed: { headers: readonly string[]; rows: readonly ParsedCsvRow[] },
  mapping: ColumnMapping,
  entityType: ImportEntityType,
  fileName?: string,
  options: ImportOptions = {},
): ImportCommitResult {
  const vehicleLookup = buildVehicleLookup(
    listVehicles(db, userId, { includeArchived: true }),
  );
  const preview = previewImport(db, userId, parsed, mapping, entityType, options);
  const mapped = mapRows(parsed.rows, parsed.headers, mapping, entityType, {
    defaults: options.defaults,
    rowOverrides: options.rowOverrides,
    vehicleLookup,
  });
  const errors: string[] = [];
  let importedCount = 0;
  let batchId: string | null = null;
  try {
    withTransaction(db, () => {
      const createdRowIds: string[] = [];
      for (const [index, m] of mapped.entries()) {
        const previewRow = preview.rows[index];
        if (!previewRow || previewRow.excluded || m.errors.length > 0 || previewRow.duplicate) continue;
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
    return {
      batchId: null,
      importedCount: 0,
      duplicateCount: preview.duplicateCount,
      errorCount: preview.errorCount,
      excludedCount: preview.excludedCount,
      errors,
    };
  }
  return {
    batchId,
    importedCount,
    duplicateCount: preview.duplicateCount,
    errorCount: preview.errorCount,
    excludedCount: preview.excludedCount,
    errors: [],
  };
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
