import type {
  ImportBatchSummary,
  RestoreConfirmResult,
  RestoreInspectResult,
  UndoImportBatchResult,
} from './backupImportTypes.js';
import type { ImportEntityType } from './importTypes.js';

type RequestJsonFn = <T>(
  path: string,
  options?: { method?: string; body?: unknown },
) => Promise<T>;

type ParseApiResponseFn = <T>(res: Response) => Promise<T>;

interface BackupImportApiDeps {
  readonly requestJson: RequestJsonFn;
  readonly parseApiResponse: ParseApiResponseFn;
}

/** Creates API methods for admin backup restore and import batch undo. */
export function createBackupImportApi(deps: BackupImportApiDeps) {
  const { requestJson, parseApiResponse } = deps;
  return {
    inspectBackupRestore: async (file: File | Blob): Promise<RestoreInspectResult> => {
      const form = new FormData();
      form.set('backup', file);
      const res = await fetch('/api/admin/backup/restore/inspect', {
        method: 'POST',
        credentials: 'same-origin',
        body: form,
      });
      return parseApiResponse<RestoreInspectResult>(res);
    },

    confirmBackupRestore: (restoreToken: string) =>
      requestJson<RestoreConfirmResult>('/api/admin/backup/restore/confirm', {
        method: 'POST',
        body: { restoreToken, confirm: true },
      }),

    cancelBackupRestore: (restoreToken: string) =>
      requestJson<{ cancelled: boolean }>(
        `/api/admin/backup/restore/${encodeURIComponent(restoreToken)}`,
        { method: 'DELETE' },
      ),

    listImportBatches: (entityType?: ImportEntityType) =>
      requestJson<{ batches: ImportBatchSummary[] }>(
        `/api/import/batches${entityType ? `?type=${encodeURIComponent(entityType)}` : ''}`,
      ),

    undoImportBatch: (batchId: string) =>
      requestJson<UndoImportBatchResult>(
        `/api/import/batches/${encodeURIComponent(batchId)}/undo`,
        { method: 'POST', body: {} },
      ),
  };
}
