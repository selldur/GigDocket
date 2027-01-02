import { useRef, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type { RestoreInspectResult } from '../api/backupImportTypes.js';
import { formatBytes } from '../utils/format.js';
import { triggerBlobDownload } from '../utils/format.js';

interface AdminBackupSectionProps {
  readonly onToast: (message: string) => void;
  readonly onDatabaseRestored: () => Promise<void>;
}

/** Admin-only section for downloading a verified SQLite snapshot and restoring from one. */
export function AdminBackupSection({
  onToast,
  onDatabaseRestored,
}: AdminBackupSectionProps) {
  const [downloading, setDownloading] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingRestore, setPendingRestore] = useState<RestoreInspectResult | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  async function handleDownloadBackup() {
    setDownloading(true);
    setError(null);
    try {
      const { blob, filename } = await api.downloadAdminBackup();
      triggerBlobDownload(blob, filename);
      onToast('Database backup downloaded.');
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to download database backup.',
      );
    } finally {
      setDownloading(false);
    }
  }

  async function handleRestoreFile(file: File | undefined) {
    if (!file) return;
    setVerifying(true);
    setRestoreError(null);
    setError(null);
    try {
      const inspected = await api.inspectBackupRestore(file);
      setPendingRestore(inspected);
    } catch (err) {
      setRestoreError(
        err instanceof ApiError ? err.message : 'That backup file could not be verified.',
      );
    } finally {
      setVerifying(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleConfirmRestore() {
    if (!pendingRestore) return;
    setRestoring(true);
    setRestoreError(null);
    try {
      await api.confirmBackupRestore(pendingRestore.restoreToken);
      setPendingRestore(null);
      await onDatabaseRestored();
    } catch (err) {
      setRestoreError(
        err instanceof ApiError ? err.message : 'Restore failed. Your current data was kept.',
      );
    } finally {
      setRestoring(false);
    }
  }

  async function handleCancelRestore() {
    if (!pendingRestore) return;
    setPendingRestore(null);
    try {
      await api.cancelBackupRestore(pendingRestore.restoreToken);
    } catch {
      // Best-effort cancel: the token expires server-side regardless.
    }
  }

  return (
    <section className="account-section">
      <h3 className="section-title" style={{ margin: 0 }}>
        Database Backup (Admin)
      </h3>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      <button
        type="button"
        className="btn-secondary"
        disabled={downloading || verifying || restoring}
        onClick={() => void handleDownloadBackup()}
      >
        {downloading ? 'Preparing Backup…' : 'Download SQLite Backup'}
      </button>

      <div style={{ marginTop: 12 }}>
        <button
          type="button"
          className="btn-secondary"
          disabled={downloading || verifying || restoring}
          onClick={() => fileInputRef.current?.click()}
        >
          {verifying ? 'Verifying Backup…' : 'Restore from Backup…'}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".db,application/octet-stream"
          hidden
          onChange={(e) => void handleRestoreFile(e.target.files?.[0])}
        />
        <p className="row-sub" style={{ margin: 0 }}>
          Restoring replaces all data. A safety backup of the current database is saved first.
        </p>
      </div>

      {restoreError && (
        <div className="error-banner" role="alert">
          {restoreError}
        </div>
      )}

      {pendingRestore && (
        <div className="restore-confirm" role="alertdialog" aria-label="Confirm database restore">
          <p style={{ margin: 0 }}>
            <strong>Restore this backup?</strong>
          </p>
          <p className="row-sub" style={{ margin: 0 }}>
            Schema v{pendingRestore.summary.schemaVersion} · {formatBytes(pendingRestore.summary.sizeBytes)} ·{' '}
            {pendingRestore.summary.userCount} users · {pendingRestore.summary.shiftCount} shifts ·{' '}
            {pendingRestore.summary.expenseCount} expenses · SHA-256{' '}
            <code>{pendingRestore.summary.sha256.slice(0, 12)}…</code>
          </p>
          <p className="row-sub" style={{ margin: 0 }}>
            A safety backup of the current database will be saved first. If your admin account
            differs in the restored backup, you may be asked to sign in again.
          </p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn-ghost"
              disabled={restoring}
              onClick={() => void handleCancelRestore()}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={restoring}
              onClick={() => void handleConfirmRestore()}
            >
              {restoring ? 'Restoring…' : 'Confirm & Restore'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
