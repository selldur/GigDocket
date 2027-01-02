import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type { DiagnosticsSnapshot } from '../api/types.js';
import { todayIsoDate, triggerBlobDownload } from '../utils/format.js';
import { BottomSheet } from './BottomSheet.js';
import { CloseIcon, CopyIcon, DownloadIcon } from './Icons.js';

interface DiagnosticsSheetProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly isOnline?: boolean;
  readonly offlineQueueCount?: number;
}

function detectServiceWorkerActive(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    'serviceWorker' in navigator && Boolean(navigator.serviceWorker.controller)
  );
}

function detectOnline(propValue: boolean | undefined): boolean {
  if (propValue !== undefined) return propValue;
  return typeof navigator !== 'undefined' ? navigator.onLine : true;
}

function formatQuickCheckLabel(
  value: DiagnosticsSnapshot['quickCheck'],
): string {
  if (value === 'ok') return 'OK';
  if (value === 'error') return 'ERROR';
  if (value === 'unavailable') return 'UNAVAILABLE';
  return '—';
}

/**
 * Bottom sheet showing the authenticated read-only, privacy-scrubbed `/diag`
 * snapshot alongside local device/offline state with non-destructive copy and
 * JSON export fallbacks.
 */
export function DiagnosticsSheet({
  open,
  onClose,
  isOnline,
  offlineQueueCount = 0,
}: DiagnosticsSheetProps) {
  const [diag, setDiag] = useState<DiagnosticsSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [capturedAt, setCapturedAt] = useState<string>(() =>
    new Date().toISOString(),
  );
  const [copied, setCopied] = useState(false);
  const [clipboardFallbackOpen, setClipboardFallbackOpen] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const fallbackRef = useRef<HTMLTextAreaElement | null>(null);
  const requestSeqRef = useRef(0);

  const online = detectOnline(isOnline);
  const swActive = detectServiceWorkerActive();

  const loadDiagnostics = useCallback(async () => {
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    setLoading(true);
    setServerError(null);
    setCapturedAt(new Date().toISOString());
    try {
      const data = await api.getDiagnostics();
      if (requestSeqRef.current !== seq) return;
      setDiag(data);
    } catch (err) {
      if (requestSeqRef.current !== seq) return;
      setDiag(null);
      setServerError(
        err instanceof ApiError ? err.message : 'Unable to load diagnostics.',
      );
    } finally {
      if (requestSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadDiagnostics();
    return () => {
      requestSeqRef.current += 1;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      setCopied(false);
      setClipboardFallbackOpen(false);
    };
  }, [open, loadDiagnostics]);

  useEffect(() => {
    if (clipboardFallbackOpen && fallbackRef.current) {
      fallbackRef.current.focus();
      fallbackRef.current.select();
    }
  }, [clipboardFallbackOpen]);

  const clientState = {
    online,
    offlineQueueCount,
    swActive,
    timestamp: capturedAt,
  };

  const jsonBundle = loading
    ? ''
    : diag
      ? JSON.stringify({ ...diag, client: clientState }, null, 2)
      : JSON.stringify(
          {
            client: clientState,
            serverError: serverError ?? 'Server unreachable.',
          },
          null,
          2,
        );

  async function handleCopy() {
    if (!jsonBundle) return;
    if (
      typeof navigator === 'undefined' ||
      !navigator.clipboard ||
      typeof navigator.clipboard.writeText !== 'function'
    ) {
      setClipboardFallbackOpen(true);
      return;
    }

    try {
      await navigator.clipboard.writeText(jsonBundle);
      setClipboardFallbackOpen(false);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      setClipboardFallbackOpen(true);
    }
  }

  function handleSave() {
    if (!jsonBundle) return;
    const blob = new Blob([jsonBundle], { type: 'application/json' });
    triggerBlobDownload(blob, `hivedocket-diagnostics-${todayIsoDate()}.json`);
  }

  const corruptCount = diag?.corruptFileCount ?? 0;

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
      <div className="kv-grid" aria-label="Device and offline state">
        <div className="kv-item">
          <div className="hero-label">Network</div>
          <div className="kv-val">{online ? 'Online' : 'Offline'}</div>
        </div>
        <div className="kv-item">
          <div className="hero-label">Sync Queue</div>
          <div className="kv-val tabular">{offlineQueueCount} pending</div>
        </div>
        <div className="kv-item">
          <div className="hero-label">Service Worker</div>
          <div className="kv-val">{swActive ? 'Active' : 'Unsupported'}</div>
        </div>
      </div>

      {loading && (
        <p className="muted" style={{ margin: 0 }}>
          Loading scrubbed diagnostics…
        </p>
      )}

      {!loading && serverError && (
        <div className="warning-banner" role="status">
          Server unreachable — showing local device diagnostics.
        </div>
      )}

      {!loading && diag && (
        <>
          {(diag.dbStatus === 'recovered' ||
            diag.lastCrashLog ||
            corruptCount > 0 ||
            diag.quickCheck === 'error') && (
            <div className="warning-banner" role="status">
              {diag.dbStatus === 'recovered'
                ? 'Database recovered from a corrupt file on startup.'
                : diag.quickCheck === 'error'
                  ? 'SQLite quick check reported an integrity issue.'
                  : corruptCount > 0
                    ? `${corruptCount} corrupt backup file(s) preserved on disk.`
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
              <div className="hero-label">Schema</div>
              <div className="kv-val tabular">
                {diag.schemaVersion !== null && diag.schemaVersion !== undefined
                  ? `v${diag.schemaVersion}`
                  : '—'}
              </div>
            </div>
            <div className="kv-item">
              <div className="hero-label">Quick Check</div>
              <div className="kv-val">
                {formatQuickCheckLabel(diag.quickCheck)}
              </div>
            </div>
            <div className="kv-item">
              <div className="hero-label">Corrupt Files</div>
              <div className="kv-val tabular">
                {diag.corruptFileCount ?? 0}
              </div>
            </div>
            <div className="kv-item">
              <div className="hero-label">Uptime</div>
              <div className="kv-val tabular">{diag.uptimeSeconds}s</div>
            </div>
          </div>
        </>
      )}

      {!loading && jsonBundle && (
        <>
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

          {clipboardFallbackOpen && (
            <div style={{ marginTop: 8 }}>
              <p className="muted" style={{ margin: '0 0 6px' }}>
                Clipboard blocked — select all and copy manually.
              </p>
              <textarea
                ref={fallbackRef}
                readOnly
                className="diag-pre"
                rows={6}
                aria-label="Manual copy diagnostics JSON"
                value={jsonBundle}
                onFocus={(e) => e.currentTarget.select()}
              />
            </div>
          )}
        </>
      )}
    </BottomSheet>
  );
}
