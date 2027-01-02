import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type { ImportBatchSummary } from '../api/backupImportTypes.js';
import type { ImportEntityType } from '../api/importTypes.js';

interface ImportHistoryPanelProps {
  readonly entityType: ImportEntityType;
  readonly onUndoComplete: () => void;
}

function formatBatchDateTime(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return isoTimestamp;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Recent import batches for one entity type, each with a one-click undo. */
export function ImportHistoryPanel({ entityType, onUndoComplete }: ImportHistoryPanelProps) {
  const [batches, setBatches] = useState<readonly ImportBatchSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [undoingId, setUndoingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listImportBatches(entityType);
      setBatches(res.batches);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Recent imports could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [entityType]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleUndo(batch: ImportBatchSummary) {
    setUndoingId(batch.id);
    try {
      const res = await api.undoImportBatch(batch.id);
      setConfirmingId(null);
      setBatches((prev) => prev.filter((b) => b.id !== batch.id));
      onUndoComplete();
      void res;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Undo failed. The rows were kept.');
    } finally {
      setUndoingId(null);
    }
  }

  if (loading) return <p className="desk-card-note">Loading recent imports…</p>;
  if (error) return <p className="import-error" role="alert">{error}</p>;
  if (batches.length === 0) return null;

  return (
    <div className="import-history" aria-label="Recent imports">
      <span className="desk-card-note">Recent imports — undo deletes exactly what the batch imported</span>
      {batches.map((batch) => (
        <div key={batch.id} className="import-history-row">
          <span>
            <strong>{batch.fileName ?? 'Imported CSV'}</strong>
            <span className="import-history-meta">
              {' '}· {formatBatchDateTime(batch.createdAt)} · {batch.importedCount} imported
              {batch.duplicateCount > 0 ? ` · ${batch.duplicateCount} duplicate${batch.duplicateCount === 1 ? '' : 's'} skipped` : ''}
            </span>
          </span>
          {confirmingId === batch.id ? (
            <span className="import-history-confirm">
              <span>Delete {batch.importedCount} row{batch.importedCount === 1 ? '' : 's'}?</span>
              <button type="button" className="btn-secondary" disabled={undoingId === batch.id} onClick={() => setConfirmingId(null)}>
                Keep
              </button>
              <button type="button" className="btn-danger" disabled={undoingId === batch.id} onClick={() => void handleUndo(batch)}>
                {undoingId === batch.id ? 'Undoing…' : 'Undo'}
              </button>
            </span>
          ) : (
            <button type="button" className="btn-ghost import-history-undo" onClick={() => setConfirmingId(batch.id)}>
              Undo
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
