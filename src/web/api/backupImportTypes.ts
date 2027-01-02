/** Shared types for admin backup restore and import batch undo. */

export interface BackupRestoreSummary {
  readonly schemaVersion: number;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly userCount: number;
  readonly shiftCount: number;
  readonly expenseCount: number;
}

export interface RestoreInspectResult {
  readonly restoreToken: string;
  readonly expiresAt: string;
  readonly summary: BackupRestoreSummary;
}

export interface RestoreConfirmResult {
  readonly restored: true;
  readonly safetyBackupName: string;
  readonly previousSchemaVersion: number | null;
  readonly restoredSchemaVersion: number | null;
}

export interface ImportBatchSummary {
  readonly id: string;
  readonly userId: string;
  readonly entityType: 'shift' | 'expense';
  readonly fileName: string | null;
  readonly importedCount: number;
  readonly duplicateCount: number;
  readonly errorCount: number;
  readonly createdAt: string;
}

export interface UndoImportBatchResult {
  readonly batchId: string;
  readonly entityType: 'shift' | 'expense';
  readonly deletedCount: number;
  readonly alreadyMissingCount: number;
}
