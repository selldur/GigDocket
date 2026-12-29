import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type { DiagnosticsSnapshot, PublicUser } from '../api/types.js';
import { todayIsoDate } from '../utils/format.js';
import { BottomSheet } from './BottomSheet.js';
import { CloseIcon, CopyIcon, DownloadIcon } from './Icons.js';

interface DiagnosticsSheetProps {
  readonly open: boolean;
  readonly user: PublicUser;
  readonly onClose: () => void;
}

/**
 * Bottom sheet showing the authenticated read-only, privacy-scrubbed `/diag`
 * snapshot with one-tap copy and JSON export.
 */
export function DiagnosticsSheet({
  open,
  onClose,
}: DiagnosticsSheetProps) {
  const [diag, setDiag] = useState<DiagnosticsSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const loadDiagnostics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getDiagnostics();
      setDiag(data);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to load diagnostics.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadDiagnostics();
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      setCopied(false);
    };
  }, [open, loadDiagnostics]);

  const jsonBundle = diag ? JSON.stringify(diag, null, 2) : '';

  async function handleCopy() {
    if (!jsonBundle) return;
    try {
      await navigator.clipboard.writeText(jsonBundle);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      setError('Clipboard access denied. Use Save JSON instead.');
    }
  }

  function handleSave() {
    if (!jsonBundle) return;
    const blob = new Blob([jsonBundle], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `gigdocket-diagnostics-${todayIsoDate()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <BottomSheet
      open={open}
      titleId="diag-sheet-title"
      onClose={onClose}
      header={
        <>
          <h2 id="diag-sheet-title">Diagnostics</h2>
          <button
            type="button"
            className="btn-ghost"
            aria-label="Close diagnostics"
            title="Close (Esc)"
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </>
      }
    >
      {loading && (
        <p className="muted" style={{ margin: 0 }}>
          Loading scrubbed diagnostics…
        </p>
      )}

      {!loading && error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}

      {!loading && diag && (
        <>
          {(diag.dbStatus === 'recovered' || diag.lastCrashLog) && (
            <div className="warning-banner" role="status">
              {diag.dbStatus === 'recovered'
                ? 'Database recovered from a corrupt file on startup.'
                : 'A scrubbed crash entry was recorded in last-crash.log.'}
            </div>
          )}

          <div className="kv-grid">
            <div className="kv-item">
              <div className="hero-label">Version</div>
              <div className="kv-val tabular">v{diag.version}</div>
            </div>
            <div className="kv-item">
              <div className="hero-label">Database</div>
              <div className="kv-val">{diag.dbStatus.toUpperCase()}</div>
            </div>
            <div className="kv-item">
              <div className="hero-label">Uptime</div>
              <div className="kv-val tabular">{diag.uptimeSeconds}s</div>
            </div>
          </div>

          <pre className="diag-pre" aria-label="Scrubbed diagnostics JSON">
            {jsonBundle}
          </pre>

          <div className="inline-actions">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void handleCopy()}
            >
              <CopyIcon />
              {copied ? 'Copied' : 'Copy Diagnostics'}
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={handleSave}
            >
              <DownloadIcon />
              Save JSON
            </button>
          </div>
        </>
      )}
    </BottomSheet>
  );
}
