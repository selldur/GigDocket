import { useCallback, useEffect, useMemo, useState } from 'react';
import { countDueMaintenance } from '../../core/maintenance.js';
import { api, ApiError } from '../api/client.js';
import type {
  ActiveShift,
  CurrentOdometersSummary,
  GigPlatform,
  MaintenanceEvent,
  MaintenanceStatus,
  ToastPayload,
  Vehicle,
} from '../api/types.js';
import type { OfflineQueueItem } from '../utils/offlineQueue.js';
import { OfflineSyncBar } from '../components/OfflineSyncBar.js';
import {
  DEFAULT_IRS_RATE_CENTS,
  startOfMonthIsoDate,
  startOfWeekIsoDate,
  startOfYearIsoDate,
  todayIsoDate,
} from '../utils/format.js';
import '../styles/desktop.css';
import '../styles/desktop-tables.css';
import { CsvImportWizard } from './CsvImportWizard.js';
import { DesktopAnalyticsView } from './DesktopAnalyticsView.js';
import { DesktopExpensesView } from './DesktopExpensesView.js';
import { DesktopShiftsView } from './DesktopShiftsView.js';
import { DesktopSidebar, type DesktopNavKey } from './DesktopSidebar.js';
import { DesktopSummaryView } from './DesktopSummaryView.js';
import { ShortcutsHelpModal } from './ShortcutsHelpModal.js';

import { readMigratedStorage } from '../utils/storageMigration.js';

type PeriodKey = 'today' | 'week' | 'month' | 'ytd' | 'all';

const IRS_ENABLED_KEY = 'hivedocket_irs_enabled';
const LEGACY_IRS_ENABLED_KEY = 'gigdocket_irs_enabled';
const IRS_RATE_KEY = 'hivedocket_irs_rate_cents';
const LEGACY_IRS_RATE_KEY = 'gigdocket_irs_rate_cents';

const PERIOD_OPTIONS: readonly { readonly key: PeriodKey; readonly label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'Week' },
  { key: 'month', label: 'Month' },
  { key: 'ytd', label: 'YTD' },
  { key: 'all', label: 'All' },
];

const VIEW_TITLES: Readonly<Record<DesktopNavKey, { readonly title: string; readonly subtitle: string }>> = {
  summary: { title: 'Hive', subtitle: 'Overview of earnings, goals, and efficiency' },
  shifts: { title: 'Shifts', subtitle: 'Sortable ledger with inline quick-edit and bulk CSV export' },
  expenses: { title: 'Expenses', subtitle: 'Expense table with side-by-side receipt lightbox' },
  analytics: { title: 'Analytics', subtitle: 'Best driving windows and IRS mileage comparison' },
};

interface DesktopShellProps {
  readonly userId: string;
  readonly refreshToken: number;
  readonly activeShift: ActiveShift | null;
  readonly vehicles: readonly Vehicle[];
  readonly platforms: readonly GigPlatform[];
  readonly maintenanceEvents: readonly MaintenanceEvent[];
  readonly maintenanceStatuses: readonly MaintenanceStatus[];
  readonly currentOdometers: CurrentOdometersSummary;
  readonly isOnline: boolean;
  readonly offlineQueue: readonly OfflineQueueItem[];
  readonly syncing: boolean;
  readonly syncAuthExpired: boolean;
  readonly confirmLogout: boolean;
  readonly onActiveShiftChange: (next: ActiveShift | null) => void;
  readonly onChanged: (payload: string | ToastPayload) => void;
  readonly onSyncNow: () => void;
  readonly onRetryItem: (id: string) => void;
  readonly onDiscardItem: (id: string) => void;
  readonly onReauthenticate: () => void;
  readonly onOpenAccount: () => void;
  readonly onOpenDiagnostics: () => void;
  readonly onLogout: () => void;
}

/** Lazy-loaded Desktop Command Center shell (`>= 960px`). */
export default function DesktopShell({
  userId,
  refreshToken,
  activeShift,
  vehicles,
  platforms,
  maintenanceEvents,
  maintenanceStatuses,
  currentOdometers,
  isOnline,
  offlineQueue,
  syncing,
  syncAuthExpired,
  confirmLogout,
  onActiveShiftChange,
  onChanged,
  onSyncNow,
  onRetryItem,
  onDiscardItem,
  onReauthenticate,
  onOpenAccount,
  onOpenDiagnostics,
  onLogout,
}: DesktopShellProps) {
  const [view, setView] = useState<DesktopNavKey>('summary');
  const [importType, setImportType] = useState<import('../api/importTypes.js').ImportEntityType | null>(null);
  const [period, setPeriod] = useState<PeriodKey>('month');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [stopBusy, setStopBusy] = useState(false);
  const [irsEnabled, setIrsEnabled] = useState(() => readBool(IRS_ENABLED_KEY, LEGACY_IRS_ENABLED_KEY));
  const [irsRateCents, setIrsRateCents] = useState(() =>
    readPosInt(IRS_RATE_KEY, LEGACY_IRS_RATE_KEY, DEFAULT_IRS_RATE_CENTS),
  );

  const dateParams = useMemo(() => {
    const today = todayIsoDate();
    if (period === 'today') return { from: today, to: today };
    if (period === 'week') return { from: startOfWeekIsoDate('mon'), to: today };
    if (period === 'month') return { from: startOfMonthIsoDate(), to: today };
    if (period === 'ytd') return { from: startOfYearIsoDate(), to: today };
    return {};
  }, [period]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'SELECT' ||
        target?.tagName === 'TEXTAREA';
      if (inField || e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === '1') setView('summary');
      else if (e.key === '2') setView('shifts');
      else if (e.key === '3') setView('expenses');
      else if (e.key === '4') setView('analytics');
      else if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleAddStop = useCallback(async () => {
    if (!activeShift || stopBusy) return;
    setStopBusy(true);
    try {
      const res = await api.updateActiveShift({ stopsDelta: 1 });
      onActiveShiftChange(res.activeShift);
      onChanged(`Stop logged (${res.activeShift.stopsCount ?? 0} total).`);
    } catch (err) {
      onChanged(err instanceof ApiError ? err.message : 'Unable to add stop.');
    } finally {
      setStopBusy(false);
    }
  }, [activeShift, stopBusy, onActiveShiftChange, onChanged]);

  const handleToggleIrs = (enabled: boolean) => {
    setIrsEnabled(enabled);
    writeValue(IRS_ENABLED_KEY, String(enabled));
  };

  const handleChangeIrsRate = (rateCents: number) => {
    setIrsRateCents(rateCents);
    writeValue(IRS_RATE_KEY, String(rateCents));
  };

  const meta = VIEW_TITLES[view];
  const maintenanceAttentionCount = useMemo(
    () => countDueMaintenance(maintenanceStatuses).attentionCount,
    [maintenanceStatuses],
  );

  return (
    <div className="desk-shell">
      <DesktopSidebar
        activeView={view}
        onSelectView={setView}
        activeShift={activeShift}
        maintenanceAttentionCount={maintenanceAttentionCount}
        stopBusy={stopBusy}
        confirmLogout={confirmLogout}
        onAddStop={() => void handleAddStop()}
        onGoToActiveShift={() => setView('shifts')}
        onOpenAccount={onOpenAccount}
        onOpenDiagnostics={onOpenDiagnostics}
        onOpenImport={(entityType) => setImportType(entityType)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onLogout={onLogout}
      />

      <main className="desk-main">
        <OfflineSyncBar
          isOnline={isOnline}
          items={[...offlineQueue]}
          syncing={syncing}
          authExpired={syncAuthExpired}
          onSyncNow={onSyncNow}
          onRetryItem={onRetryItem}
          onDiscardItem={onDiscardItem}
          onReauthenticate={onReauthenticate}
        />

        <header className="desk-header">
          <div>
            <h1 className="desk-title">{meta.title}</h1>
            <p className="desk-subtitle">{meta.subtitle}</p>
          </div>
          <div className="desk-header-controls">
            <div className="segmented" role="group" aria-label="Time Period" style={{ minWidth: 320 }}>
              {PERIOD_OPTIONS.map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={period === key}
                  onClick={() => setPeriod(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </header>

        {view === 'summary' && (
          <DesktopSummaryView
            userId={userId}
            period={period}
            dateParams={dateParams}
            refreshToken={refreshToken}
            vehicles={vehicles}
            maintenanceEvents={maintenanceEvents}
            maintenanceStatuses={maintenanceStatuses}
            currentOdometers={currentOdometers}
            irsEnabled={irsEnabled}
            irsRateCents={irsRateCents}
            onToggleIrs={handleToggleIrs}
            onChangeIrsRate={handleChangeIrsRate}
            onOpenDiagnostics={onOpenDiagnostics}
            onShowToast={onChanged}
          />
        )}

        {view === 'shifts' && (
          <DesktopShiftsView
            dateParams={dateParams}
            refreshToken={refreshToken}
            onChanged={onChanged}
            onOpenDiagnostics={onOpenDiagnostics}
          />
        )}

        {view === 'expenses' && (
          <DesktopExpensesView
            dateParams={dateParams}
            refreshToken={refreshToken}
            onChanged={onChanged}
            onOpenDiagnostics={onOpenDiagnostics}
          />
        )}

        {view === 'analytics' && (
          <DesktopAnalyticsView
            dateParams={dateParams}
            refreshToken={refreshToken}
            irsRateCents={irsRateCents}
            onChangeIrsRate={handleChangeIrsRate}
            onOpenDiagnostics={onOpenDiagnostics}
          />
        )}
      </main>

      <ShortcutsHelpModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      {importType && (
        <CsvImportWizard
          entityType={importType}
          vehicles={vehicles}
          platforms={platforms}
          onClose={() => setImportType(null)}
          onImported={() => onChanged('Import complete. Data refreshed.')}
        />
      )}
    </div>
  );
}

function readBool(key: string, legacyKey: string): boolean {
  try { return readMigratedStorage(window.localStorage, key, legacyKey) === 'true'; } catch { return false; }
}

function readPosInt(key: string, legacyKey: string, fallback: number): number {
  try {
    const val = Number(readMigratedStorage(window.localStorage, key, legacyKey));
    return Number.isInteger(val) && val > 0 ? val : fallback;
  } catch { return fallback; }
}

function writeValue(key: string, value: string): void {
  try { window.localStorage.setItem(key, value); } catch { /* ignore */ }
}
