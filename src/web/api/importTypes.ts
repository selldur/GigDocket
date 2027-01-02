/** Shared types for the desktop CSV import wizard. */

export type ImportEntityType = 'shift' | 'expense';

/** Target field → CSV header. Missing entries mean "unmapped". */
export type ColumnMapping = Readonly<Record<string, string>>;

/** Fallback values applied only to rows missing that column (non-destructive). */
export interface ImportDefaults {
  readonly platform?: string;
  readonly category?: string;
  readonly vehicleId?: string | null;
}

/** Per-row canonical field overrides keyed by stringified `rowIndex`. */
export type ImportRowOverrides = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** Counts of rows missing bulk-fillable fields before active defaults are applied. */
export interface ImportMissingCounts {
  readonly platform: number;
  readonly category: number;
  readonly vehicle: number;
}

export interface ImportParseResult {
  readonly headers: readonly string[];
  readonly rowCount: number;
  readonly previewRows: readonly (readonly string[])[];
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

export interface ImportPreset {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly entityType: ImportEntityType;
  readonly columnMapping: ColumnMapping;
  readonly createdAt: string;
  readonly updatedAt: string;
}
