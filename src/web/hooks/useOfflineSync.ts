import {
  useCallback,
  useEffect,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { api } from '../api/client.js';
import type { PublicUser, ToastPayload } from '../api/types.js';
import {
  defaultOfflineQueueStorage,
  isNetworkError,
  saveOfflineUserHint,
  type OfflineQueueItem,
} from '../utils/offlineQueue.js';
import { syncUserQueue } from '../utils/offlineSync.js';

/** Options passed to `useOfflineSync`. */
export interface UseOfflineSyncOptions {
  readonly user: PublicUser | null;
  readonly bootedOfflineRef: MutableRefObject<boolean>;
  readonly showToast: (payload: string | ToastPayload) => void;
  readonly onSynced: () => void;
}

/** Connectivity and offline queue state returned by `useOfflineSync`. */
export interface UseOfflineSyncResult {
  readonly isOnline: boolean;
  readonly offlineQueue: OfflineQueueItem[];
  readonly syncing: boolean;
  readonly syncAuthExpired: boolean;
  readonly setSyncAuthExpired: Dispatch<SetStateAction<boolean>>;
  readonly refreshOfflineQueue: () => Promise<void>;
  readonly runSync: (onlyItemId?: string) => Promise<void>;
  readonly handleDiscardQueueItem: (id: string) => Promise<void>;
  readonly clearQueueState: (targetUserId?: string) => Promise<void>;
}

/** Pure guard determining whether background auto-sync should trigger. */
export function shouldAutoSync(state: {
  readonly hasUser: boolean;
  readonly isOnline: boolean;
  readonly queueLength: number;
  readonly syncAuthExpired: boolean;
  readonly syncErrorPaused: boolean;
  readonly syncing: boolean;
}): boolean {
  return (
    state.hasUser &&
    state.isOnline &&
    state.queueLength > 0 &&
    !state.syncAuthExpired &&
    !state.syncErrorPaused &&
    !state.syncing
  );
}

/**
 * Tracks browser online/offline state, loads the user's IndexedDB offline queue,
 * and replays queued entries automatically when connectivity returns.
 */
export function useOfflineSync({
  user,
  bootedOfflineRef,
  showToast,
  onSynced,
}: UseOfflineSyncOptions): UseOfflineSyncResult {
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueueItem[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [syncAuthExpired, setSyncAuthExpired] = useState(false);
  const [syncErrorPaused, setSyncErrorPaused] = useState(false);

  const clearQueueState = useCallback(
    async (targetUserId?: string) => {
      const uid = targetUserId ?? user?.id;
      if (uid) {
        try {
          await defaultOfflineQueueStorage.clearUser(uid);
        } catch {
          // Best-effort IndexedDB cleanup on sign-out.
        }
      }
      setOfflineQueue([]);
      setSyncAuthExpired(false);
      setSyncErrorPaused(false);
    },
    [user],
  );

  const refreshOfflineQueue = useCallback(async () => {
    if (!user) {
      setOfflineQueue([]);
      return;
    }
    try {
      const items = await defaultOfflineQueueStorage.list(user.id);
      setOfflineQueue(items);
    } catch {
      setOfflineQueue([]);
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setOfflineQueue([]);
      return;
    }
    void refreshOfflineQueue();
  }, [user, refreshOfflineQueue]);

  const runSync = useCallback(
    async (onlyItemId?: string) => {
      if (!user || !isOnline || syncing) {
        return;
      }
      setSyncing(true);
      setSyncErrorPaused(false);
      try {
        if (bootedOfflineRef.current) {
          try {
            const status = await api.getAuthStatus();
            if (!status.user) {
              setSyncAuthExpired(true);
              showToast('Session expired — sign in to sync queued items.');
              return;
            }
            saveOfflineUserHint(status.user);
            bootedOfflineRef.current = false;
          } catch (err) {
            if (isNetworkError(err)) {
              setSyncErrorPaused(true);
              return;
            }
            throw err;
          }
        }

        const result = await syncUserQueue(user.id, { onlyItemId });
        const remaining = await defaultOfflineQueueStorage.list(user.id);
        setOfflineQueue(remaining);

        if (result.pausedReason === 'auth_expired') {
          setSyncAuthExpired(true);
          showToast('Session expired — sign in to sync queued items.');
        } else if (result.pausedReason === 'error') {
          setSyncErrorPaused(true);
          if (result.syncedCount > 0) {
            onSynced();
          }
        } else if (result.syncedCount > 0) {
          setSyncAuthExpired(false);
          setSyncErrorPaused(false);
          onSynced();
          showToast(
            `Synced ${result.syncedCount} queued ${result.syncedCount === 1 ? 'item' : 'items'}.`,
          );
        }
      } catch {
        setSyncErrorPaused(true);
      } finally {
        setSyncing(false);
      }
    },
    [user, isOnline, syncing, bootedOfflineRef, showToast, onSynced],
  );

  const handleDiscardQueueItem = useCallback(
    async (id: string) => {
      await defaultOfflineQueueStorage.remove(id);
      setSyncErrorPaused(false);
      await refreshOfflineQueue();
      showToast('Queued item discarded.');
    },
    [refreshOfflineQueue, showToast],
  );

  useEffect(() => {
    const handleOnline = () => {
      setSyncErrorPaused(false);
      setIsOnline(true);
      onSynced();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [onSynced]);

  useEffect(() => {
    if (
      shouldAutoSync({
        hasUser: Boolean(user),
        isOnline,
        queueLength: offlineQueue.length,
        syncAuthExpired,
        syncErrorPaused,
        syncing,
      })
    ) {
      void runSync();
    }
  }, [
    user,
    isOnline,
    offlineQueue.length,
    syncAuthExpired,
    syncErrorPaused,
    syncing,
    runSync,
  ]);

  return {
    isOnline,
    offlineQueue,
    syncing,
    syncAuthExpired,
    setSyncAuthExpired,
    refreshOfflineQueue,
    runSync,
    handleDiscardQueueItem,
    clearQueueState,
  };
}
