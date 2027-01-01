/** Shared types for the desktop CSV import wizard. */

export type ImportEntityType = 'shift' | 'expense';

/** Target field → CSV header. Missing entries mean "unmapped". */
export type ColumnMapping = Readonly<Record<string, string>>;

export interface ImportParseResult {
  readonly headers: readonly string[];
  readonly rowCount: number;
  readonly previewRows: readonly (readonly string[])[];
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

export interface ImportPreset {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly entityType: ImportEntityType;
  readonly columnMapping: ColumnMapping;
  readonly createdAt: string;
  readonly updatedAt: string;
}
