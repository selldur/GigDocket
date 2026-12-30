import { useEffect, useRef } from 'react';
import { api } from '../api/client.js';
import type { PublicUser, ToastPayload } from '../api/types.js';

interface UseDiagnosticsAlertOptions {
  readonly user: PublicUser | null;
  readonly isOnline: boolean;
  readonly showToast: (payload: string | ToastPayload) => void;
  readonly onOpenDiagnostics: () => void;
}

/**
 * Checks `/diag` once per authenticated online session for startup recovery/crash
 * notices and binds the `Ctrl/Cmd+Shift+L` diagnostics shortcut.
 */
export function useDiagnosticsAlert({
  user,
  isOnline,
  showToast,
  onOpenDiagnostics,
}: UseDiagnosticsAlertOptions) {
  const checkedForRef = useRef<string | null>(null);

  useEffect(() => {
    if (!user) {
      checkedForRef.current = null;
      return;
    }
    if (!isOnline || checkedForRef.current === user.id) return;

    checkedForRef.current = user.id;
    let cancelled = false;
    void api
      .getDiagnostics()
      .then((snapshot) => {
        if (cancelled) return;
        if (snapshot.dbStatus === 'recovered') {
          showToast({
            message: 'Database recovered from a corrupt file on startup.',
            actionLabel: 'Diagnostics',
            onAction: onOpenDiagnostics,
          });
        } else if (snapshot.lastCrashLog) {
          showToast({
            message: 'A recent crash entry was recorded in diagnostics.',
            actionLabel: 'Diagnostics',
            onAction: onOpenDiagnostics,
          });
        }
      })
      .catch(() => {
        // Never disrupt boot if diagnostics check fails offline.
      });
    return () => {
      cancelled = true;
    };
  }, [user, isOnline, showToast, onOpenDiagnostics]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'l') {
        if (user) {
          e.preventDefault();
          onOpenDiagnostics();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user, onOpenDiagnostics]);
}
