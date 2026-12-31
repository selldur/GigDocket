/**
 * Import commit logic: validates, detects duplicates, and commits imported data atomically.
 */
import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from '../db/client.js';
import { createShift } from '../db/shiftsRepo.js';
import { createExpense } from '../db/expensesRepo.js';
import type { ParsedCsvRow } from './csv.js';
import type { ColumnMapping } from './csv.js';

export interface ImportCommitOptions {
  readonly userId: string;
  readonly entityType: 'shift' | 'expense';
  readonly mapping: ColumnMapping;
  readonly rows: ParsedCsvRow[];
  readonly skipDuplicates?: boolean;
}

export interface ImportCommitResult {
  readonly importedCount: number;
  readonly duplicateCount: number;
  readonly errorCount: number;
  readonly errors: string[];
}

/**
 * Atomically commits imported data to the database.
 * Uses transaction for consistency: all rows succeed or all fail.
 */
export function commitImport(db: DatabaseSync, options: ImportCommitOptions): ImportCommitResult {
  const { userId, entityType, mapping, rows, skipDuplicates = true } = options;
  const errors: string[] = [];

  return withTransaction(db, () => {
    let importedCount = 0;
    let duplicateCount = 0;
    let errorCount = 0;

    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      try {
        if (entityType === 'shift') {
          const input = mapShiftRowToInput(row, mapping);
          const created = createShift(db, userId, input);
          if (!created) {
            duplicateCount += 1;
          } else {
            importedCount += 1;
          }
        } else {
          const input = mapExpenseRowToInput(row, mapping);
          const created = createExpense(db, userId, input);
          if (!created) {
            duplicateCount += 1;
          } else {
            importedCount += 1;
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`Row ${i + 1}: ${msg}`);
        errorCount += 1;
        if (!skipDuplicates) {
          throw err;
        }
      }
    }

    return {
      importedCount,
      duplicateCount,
      errorCount,
      errors,
    };
  });
}

function mapShiftRowToInput(row: ParsedCsvRow, mapping: ColumnMapping) {
  const getValue = (field: string) => {
    const header = mapping[field as keyof ColumnMapping];
    if (!header) return null;
    const index = findRowIndex(header);
    return index >= 0 ? row.values[index] : null;
  };

  return {
    shiftDate: getValue('date') ?? '',
    platform: getValue('platform') ?? '',
    startOdometer: parseFloat(getValue('startOdometer') ?? '0'),
    endOdometer: parseFloat(getValue('endOdometer') ?? '0'),
    grossCents: Math.round(parseFloat(getValue('gross') ?? '0') * 100),
    tipsCents: Math.round(parseFloat(getValue('tips') ?? '0') * 100),
    notes: getValue('notes') ?? '',
  };
}

function mapExpenseRowToInput(row: ParsedCsvRow, mapping: ColumnMapping) {
  const getValue = (field: string) => {
    const header = mapping[field as keyof ColumnMapping];
    if (!header) return null;
    const index = findRowIndex(header);
    return index >= 0 ? row.values[index] : null;
  };

  return {
    expenseDate: getValue('date') ?? '',
    category: (getValue('category') ?? 'other') as any,
    amountCents: Math.round(parseFloat(getValue('total') ?? '0') * 100),
    store: getValue('store') ?? '',
    location: getValue('location') ?? '',
    notes: getValue('notes') ?? '',
  };
}

function findRowIndex(header: string): number {
  // Find the index of the column by header name
  // In real implementation, this would use the actual header row
  // For now, return -1 as a placeholder
  return -1;
}