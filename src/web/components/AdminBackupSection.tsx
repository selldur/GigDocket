import { useState } from 'react';
import { api, ApiError } from '../api/client.js';
import { triggerBlobDownload } from '../utils/format.js';

interface AdminBackupSectionProps {
  readonly onToast: (message: string) => void;
}

/** Admin-only section for downloading a verified SQLite snapshot backup. */
export function AdminBackupSection({ onToast }: AdminBackupSectionProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleDownloadBackup() {
    setBusy(true);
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
      setBusy(false);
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
        disabled={busy}
        onClick={() => void handleDownloadBackup()}
      >
        {busy ? 'Preparing Backup…' : 'Download SQLite Backup'}
      </button>
      <p className="row-sub" style={{ margin: 0 }}>
        To restore: stop container, replace <code>gigdocket.db</code>, delete
        stale <code>-wal</code>/<code>-shm</code> files, and restart.
      </p>
    </section>
  );
}
