import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { api } from '../api/client.js';
import type { PublicUser } from '../api/types.js';
import {
  clearOfflineUserHint,
  isNetworkError,
  loadOfflineUserHint,
  saveOfflineUserHint,
} from '../utils/offlineQueue.js';

/** Session state returned by `useAppSession`. */
export interface UseAppSessionResult {
  readonly checkingAuth: boolean;
  readonly authLoadError: string | null;
  readonly needsBootstrap: boolean;
  readonly user: PublicUser | null;
  readonly setUser: Dispatch<SetStateAction<PublicUser | null>>;
  readonly activeSessionCount: number;
  readonly setActiveSessionCount: Dispatch<SetStateAction<number>>;
  readonly setNeedsBootstrap: Dispatch<SetStateAction<boolean>>;
  readonly bootedOfflineRef: MutableRefObject<boolean>;
  readonly checkSession: () => Promise<void>;
}

/**
 * Checks `/api/auth/status` on mount with offline cold-launch fallback using
 * the non-secret cached public user hint.
 */
export function useAppSession(): UseAppSessionResult {
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [authLoadError, setAuthLoadError] = useState<string | null>(null);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [activeSessionCount, setActiveSessionCount] = useState(1);
  const bootedOfflineRef = useRef(false);

  const checkSession = useCallback(async () => {
    setCheckingAuth(true);
    setAuthLoadError(null);
    try {
      const status = await api.getAuthStatus();
      setNeedsBootstrap(status.needsBootstrap);
      setUser(status.user);
      setActiveSessionCount(status.activeSessionCount ?? (status.user ? 1 : 0));
      if (status.user) {
        saveOfflineUserHint(status.user);
        bootedOfflineRef.current = false;
      } else {
        clearOfflineUserHint();
      }
    } catch (err) {
      if (isNetworkError(err)) {
        const hint = loadOfflineUserHint();
        if (hint) {
          bootedOfflineRef.current = true;
          setNeedsBootstrap(false);
          setUser(hint);
          setAuthLoadError(null);
          return;
        }
      }
      setUser(null);
      setAuthLoadError(
        err instanceof Error
          ? err.message
          : 'Unable to reach the HiveDocket server.',
      );
    } finally {
      setCheckingAuth(false);
    }
  }, []);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  return {
    checkingAuth,
    authLoadError,
    needsBootstrap,
    user,
    setUser,
    activeSessionCount,
    setActiveSessionCount,
    setNeedsBootstrap,
    bootedOfflineRef,
    checkSession,
  };
}
