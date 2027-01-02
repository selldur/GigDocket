import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api/client.js';
import type { ActiveShift, TabKey, ToastPayload } from './api/types.js';
import { AccountSheet } from './components/AccountSheet.js';
import { AuthScreen } from './components/AuthScreen.js';
import { DiagnosticsSheet } from './components/DiagnosticsSheet.js';
import { ExpensesTab } from './components/ExpensesTab.js';
import { FloatingTabBar } from './components/FloatingTabBar.js';
import { DiagIcon, LogoutIcon, UserIcon } from './components/Icons.js';
import { OfflineSyncBar } from './components/OfflineSyncBar.js';
import { ShiftsTab } from './components/ShiftsTab.js';
import { TodayTab } from './components/TodayTab.js';
import { useAppSession } from './hooks/useAppSession.js';
import { useDiagnosticsAlert } from './hooks/useDiagnosticsAlert.js';
import { useIsDesktop } from './hooks/useIsDesktop.js';
import { useOfflineSync } from './hooks/useOfflineSync.js';
import { useUserCatalog } from './hooks/useUserCatalog.js';

const DesktopShell = lazy(() => import('./desktop/DesktopShell.js'));
import { useToast } from './hooks/useToast.js';
import { clearUserDrafts } from './utils/draftCheckpoint.js';
import { clearCachedPreferences } from './utils/goalPreferences.js';
import {
  clearCachedActiveShift,
  clearCachedPeriodViews,
  loadCachedActiveShift,
  saveCachedActiveShift,
} from './utils/offlineCache.js';
import {
  clearOfflineUserHint,
  deriveEffectiveActiveShift,
  saveOfflineUserHint,
} from './utils/offlineQueue.js';
import { registerServiceWorker } from './utils/registerSw.js';

export type { ToastPayload };

/** Root Clean Native iOS PWA shell coordinating auth, tabs, bottom sheets, and offline sync. */
export function App() {
  const { toast, showToast, dismissToast } = useToast();
  const {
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
  } = useAppSession();

  const isDesktop = useIsDesktop();
  const [activeTab, setActiveTab] = useState<TabKey>('today');
  const [activeShift, setActiveShift] = useState<ActiveShift | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const {
    vehicles,
    platforms,
    maintenanceEvents,
    maintenanceStatuses,
    currentOdometers,
    refreshVehicles,
    refreshPlatforms,
  } = useUserCatalog(user, refreshToken);
  const [diagOpen, setDiagOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const logoutTimerRef = useRef<number | null>(null);
  const openDiagnostics = useCallback(() => setDiagOpen(true), []);

  const updateActiveShift = useCallback(
    (nextShift: ActiveShift | null) => {
      setActiveShift(nextShift);
      if (user) {
        saveCachedActiveShift(user.id, nextShift);
      }
    },
    [user],
  );

  const refreshActiveShift = useCallback(async () => {
    try {
      const res = await api.getActiveShift();
      updateActiveShift(res.activeShift);
    } catch {
      // Tab-level loaders surface connectivity errors; keep current cached state.
    }
  }, [updateActiveShift]);

  const handleSynced = useCallback(() => {
    setRefreshToken((n) => n + 1);
    void refreshActiveShift();
  }, [refreshActiveShift]);

  const {
    isOnline,
    offlineQueue,
    syncing,
    syncAuthExpired,
    setSyncAuthExpired,
    refreshOfflineQueue,
    runSync,
    handleDiscardQueueItem,
    clearQueueState,
  } = useOfflineSync({
    user,
    bootedOfflineRef,
    showToast,
    onSynced: handleSynced,
  });

  useDiagnosticsAlert({
    user,
    isOnline,
    showToast,
    onOpenDiagnostics: openDiagnostics,
  });

  useEffect(() => {
    if (!user) {
      setActiveShift(null);
      return;
    }
    const cached = loadCachedActiveShift(user.id);
    if (cached) {
      setActiveShift((prev) => prev ?? cached);
    }
    void refreshActiveShift();
  }, [user, refreshToken, refreshActiveShift]);

  useEffect(() => {
    return registerServiceWorker((applyUpdate) => {
      showToast({
        message: 'New version of HiveDocket ready.',
        actionLabel: 'Reload',
        onAction: applyUpdate,
      });
    });
  }, [showToast]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && user) {
        setRefreshToken((n) => n + 1);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () =>
      document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [user]);

  useEffect(() => {
    return () => {
      if (logoutTimerRef.current !== null) {
        window.clearTimeout(logoutTimerRef.current);
      }
    };
  }, []);

  const clearLocalUserState = useCallback(async () => {
    if (user) {
      clearUserDrafts(user.id);
      clearCachedPreferences(user.id);
      clearCachedActiveShift(user.id);
      clearCachedPeriodViews(user.id);
      await clearQueueState(user.id);
    }
    clearOfflineUserHint();
    setSyncAuthExpired(false);
    setUser(null);
    setActiveShift(null);
    setActiveSessionCount(0);
    setDiagOpen(false);
    setAccountOpen(false);
    setActiveTab('today');
    await checkSession();
  }, [
    user,
    clearQueueState,
    setSyncAuthExpired,
    setUser,
    setActiveSessionCount,
    checkSession,
  ]);

  async function handleLogout() {
    if (!confirmLogout) {
      setConfirmLogout(true);
      showToast(
        offlineQueue.length > 0
          ? `${offlineQueue.length} unsynced item(s) — tap Sign out again to discard and sign out.`
          : 'Tap Sign out again to confirm.',
      );
      if (logoutTimerRef.current !== null) {
        window.clearTimeout(logoutTimerRef.current);
      }
      logoutTimerRef.current = window.setTimeout(() => {
        setConfirmLogout(false);
        logoutTimerRef.current = null;
      }, 4000);
      return;
    }

    setConfirmLogout(false);
    if (logoutTimerRef.current !== null) {
      window.clearTimeout(logoutTimerRef.current);
      logoutTimerRef.current = null;
    }

    try {
      await api.logout();
    } catch (err) {
      showToast(
        err instanceof Error
          ? `Sign out issue: ${err.message}`
          : 'Could not reach server while signing out.',
      );
    } finally {
      await clearLocalUserState();
    }
  }

  function handleDataChanged(payload: string | ToastPayload) {
    setRefreshToken((n) => n + 1);
    showToast(payload);
  }

  async function handleQueuedOffline(message: string) {
    await refreshOfflineQueue();
    showToast(message);
  }

  if (checkingAuth) {
    return (
      <main className="auth-wrap">
        <div className="state-box">
          <p className="muted">Loading HiveDocket…</p>
        </div>
      </main>
    );
  }

  if (!user && authLoadError) {
    return (
      <main className="auth-wrap">
        <section className="surface state-box" role="alert">
          <h1 className="page-title">Unable to Connect</h1>
          <p className="muted">{authLoadError}</p>
          <button
            type="button"
            className="btn-primary"
            onClick={() => void checkSession()}
          >
            Retry
          </button>
        </section>
      </main>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        needsBootstrap={needsBootstrap}
        onAuthenticated={(authenticatedUser, msg) => {
          saveOfflineUserHint(authenticatedUser);
          bootedOfflineRef.current = false;
          setSyncAuthExpired(false);
          setUser(authenticatedUser);
          setActiveSessionCount(1);
          setNeedsBootstrap(false);
          setActiveTab('today');
          showToast(msg);
        }}
      />
    );
  }

  const effectiveActiveShift = deriveEffectiveActiveShift(
    activeShift,
    offlineQueue,
    user.id,
  );

  const sharedOverlays = (
    <>
      <DiagnosticsSheet
        open={diagOpen}
        isOnline={isOnline}
        offlineQueueCount={offlineQueue.length}
        onClose={() => setDiagOpen(false)}
      />

      <AccountSheet
        open={accountOpen}
        user={user}
        activeSessionCount={activeSessionCount}
        offlineQueueCount={offlineQueue.length}
        vehicles={vehicles}
        platforms={platforms}
        onVehiclesChanged={refreshVehicles}
        onPlatformsChanged={refreshPlatforms}
        onClose={() => setAccountOpen(false)}
        onToast={showToast}
        onDatabaseRestored={async () => {
          if (user) {
            clearUserDrafts(user.id);
            clearCachedActiveShift(user.id);
            clearCachedPeriodViews(user.id);
            clearCachedPreferences(user.id);
            await clearQueueState(user.id);
          }
          clearOfflineUserHint();
          setSyncAuthExpired(false);
          setActiveShift(null);
          setAccountOpen(false);
          await checkSession();
          setRefreshToken((n) => n + 1);
          showToast('Database restored.');
        }}
        onSignedOutAll={() => {
          void clearLocalUserState().then(() => {
            showToast('Signed out of all devices.');
          });
        }}
      />

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          <span>{toast.message}</span>
          {toast.actionLabel && toast.onAction && (
            <button
              type="button"
              className="toast-action"
              onClick={() => {
                toast.onAction?.();
                dismissToast();
              }}
            >
              {toast.actionLabel}
            </button>
          )}
        </div>
      )}
    </>
  );

  if (isDesktop) {
    return (
      <>
        <Suspense fallback={<main className="auth-wrap"><div className="state-box"><p className="muted">Loading Desktop…</p></div></main>}>
          <DesktopShell
            userId={user.id}
            refreshToken={refreshToken}
            activeShift={effectiveActiveShift}
            vehicles={vehicles}
            platforms={platforms}
            maintenanceEvents={maintenanceEvents}
            maintenanceStatuses={maintenanceStatuses}
            currentOdometers={currentOdometers}
            isOnline={isOnline}
            offlineQueue={offlineQueue}
            syncing={syncing}
            syncAuthExpired={syncAuthExpired}
            confirmLogout={confirmLogout}
            onActiveShiftChange={updateActiveShift}
            onChanged={handleDataChanged}
            onSyncNow={() => void runSync()}
            onRetryItem={(id) => void runSync(id)}
            onDiscardItem={(id) => void handleDiscardQueueItem(id)}
            onReauthenticate={() => { setUser(null); setSyncAuthExpired(false); void checkSession(); }}
            onOpenAccount={() => setAccountOpen(true)}
            onOpenDiagnostics={() => setDiagOpen(true)}
            onLogout={() => void handleLogout()}
          />
        </Suspense>
        {sharedOverlays}
      </>
    );
  }

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand">
          <img src="/icons/icon.svg?v=2" alt="" />
          <span>HiveDocket</span>
        </div>
        <div className="top-actions">
          <button
            type="button"
            className="btn-ghost"
            aria-label="Open account settings"
            title="Account & Security"
            onClick={() => setAccountOpen(true)}
          >
            <UserIcon />
          </button>
          <button
            type="button"
            className="btn-ghost"
            aria-label="Open diagnostics"
            title="Diagnostics (Ctrl+Shift+L)"
            onClick={() => setDiagOpen(true)}
          >
            <DiagIcon />
          </button>
          <button
            type="button"
            className={`btn-ghost ${confirmLogout ? 'danger' : ''}`}
            aria-label={confirmLogout ? 'Confirm sign out' : 'Sign out'}
            title={confirmLogout ? 'Tap again to sign out' : 'Sign out'}
            onClick={() => void handleLogout()}
          >
            <LogoutIcon />
          </button>
        </div>
      </header>

      <OfflineSyncBar
        isOnline={isOnline}
        items={offlineQueue}
        syncing={syncing}
        authExpired={syncAuthExpired}
        onSyncNow={() => void runSync()}
        onRetryItem={(id) => void runSync(id)}
        onDiscardItem={(id) => void handleDiscardQueueItem(id)}
        onReauthenticate={() => {
          setUser(null);
          setSyncAuthExpired(false);
          void checkSession();
        }}
      />

      <main className="main-content">
        {activeTab === 'today' && (
          <TodayTab
            userId={user.id}
            refreshToken={refreshToken}
            activeShift={effectiveActiveShift}
            onGoToShifts={() => setActiveTab('shifts')}
            onOpenDiagnostics={() => setDiagOpen(true)}
            onShowToast={showToast}
          />
        )}
        {activeTab === 'shifts' && (
          <ShiftsTab
            userId={user.id}
            refreshToken={refreshToken}
            activeShift={effectiveActiveShift}
            vehicles={vehicles}
            platforms={platforms}
            offlineQueue={offlineQueue}
            onActiveShiftChange={updateActiveShift}
            onChanged={handleDataChanged}
            onQueuedOffline={handleQueuedOffline}
            onOpenDiagnostics={() => setDiagOpen(true)}
          />
        )}
        {activeTab === 'expenses' && (
          <ExpensesTab
            userId={user.id}
            refreshToken={refreshToken}
            activeShift={effectiveActiveShift}
            vehicles={vehicles}
            maintenanceEvents={maintenanceEvents}
            maintenanceStatuses={maintenanceStatuses}
            currentOdometers={currentOdometers}
            onGoToShifts={() => setActiveTab('shifts')}
            onChanged={handleDataChanged}
            onQueuedOffline={handleQueuedOffline}
            onOpenDiagnostics={() => setDiagOpen(true)}
          />
        )}
      </main>

      <FloatingTabBar activeTab={activeTab} onSelectTab={setActiveTab} />
      {sharedOverlays}
    </div>
  );
}
