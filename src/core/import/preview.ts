/**
 * Import preview logic: validates parsed CSV rows and detects duplicates.
 */
import type { ParsedCsvRow } from './csv.js';

export interface ImportPreviewRow {
  readonly values: string[];
  readonly duplicateOf?: string;
  readonly errors: string[];
}

export interface ImportPreviewResult {
  readonly rows: ImportPreviewRow[];
  readonly totalRows: number;
  readonly duplicateCount: number;
  readonly errorCount: number;
}

/**
 * Create an import preview for parsed CSV rows.
 * Detects duplicates based on key fields and validates data structure.
 */
export function previewImport(
  rows: ParsedCsvRow[],
  keyFields: (index: number, row: ParsedCsvRow) => string[],
  validateRow: (row: ParsedCsvRow) => string[],
): ImportPreviewResult {
  const seen = new Map<string, number>();
  const previewRows: ImportPreviewRow[] = [];
  let duplicateCount = 0;
  let errorCount = 0;

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const errors = validateRow(row);
    const keyValues = keyFields(i, row);
    const duplicateOf = findDuplicate(seen, keyValues, i);

    if (duplicateOf !== null) {
      duplicateCount += 1;
    }
    if (errors.length > 0) {
      errorCount += 1;
    }

    previewRows.push({
      values: row.values,
      duplicateOf,
      errors,
    });
  }

  return {
    rows: previewRows,
    totalRows: rows.length,
    duplicateCount,
    errorCount,
  };
}

function findDuplicate(
  seen: Map<string, number>,
  keyValues: string[],
  currentIndex: number,
): string | null {
  for (const value of keyValues) {
    if (value === '') continue;
    const key = `import-${value}`;
    if (seen.has(key)) {
      const firstIndex = seen.get(key)!;
      return `row ${firstIndex + 1}`;
    }
    seen.set(key, currentIndex);
  }
  return null;
}