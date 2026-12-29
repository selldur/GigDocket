import { useCallback, useEffect, useRef, useState } from 'react';
import type { ToastPayload } from '../api/types.js';

/** Transient toast banner state and auto-dismiss timer controller. */
export interface UseToastResult {
  readonly toast: ToastPayload | null;
  readonly showToast: (payload: string | ToastPayload) => void;
  readonly dismissToast: () => void;
}

/**
 * Manages ephemeral status toasts with optional 5s Undo actions.
 * Clears any pending timer automatically on unmount.
 */
export function useToast(): UseToastResult {
  const [toast, setToast] = useState<ToastPayload | null>(null);
  const timerRef = useRef<number | null>(null);

  const dismissToast = useCallback(() => {
    setToast(null);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const showToast = useCallback((payload: string | ToastPayload) => {
    const next: ToastPayload =
      typeof payload === 'string' ? { message: payload } : payload;
    setToast(next);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    const durationMs = next.onAction ? 5000 : 3200;
    timerRef.current = window.setTimeout(() => {
      setToast(null);
      timerRef.current = null;
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  return { toast, showToast, dismissToast };
}
