import { useEffect, useState } from 'react';
import type { ActiveShift } from '../api/types.js';
import { DiagIcon, DownloadIcon, ExpensesIcon, LogoutIcon, ShiftsIcon, TodayIcon, UserIcon } from '../components/Icons.js';
import { formatElapsed } from '../utils/format.js';

export type DesktopNavKey = 'summary' | 'shifts' | 'expenses' | 'analytics';

interface DesktopSidebarProps {
  readonly activeView: DesktopNavKey;
  readonly onSelectView: (view: DesktopNavKey) => void;
  readonly activeShift: ActiveShift | null;
  readonly maintenanceAttentionCount?: number;
  readonly stopBusy: boolean;
  readonly confirmLogout: boolean;
  readonly onAddStop: () => void;
  readonly onGoToActiveShift: () => void;
  readonly onOpenAccount: () => void;
  readonly onOpenDiagnostics: () => void;
  readonly onOpenImport: (entityType: 'shift' | 'expense') => void;
  readonly onOpenShortcuts: () => void;
  readonly onLogout: () => void;
}

/** Persistent left sidebar for the `>= 960px` Desktop Command Center. */
export function DesktopSidebar({
  activeView,
  onSelectView,
  activeShift,
  maintenanceAttentionCount = 0,
  stopBusy,
  confirmLogout,
  onAddStop,
  onGoToActiveShift,
  onOpenAccount,
  onOpenDiagnostics,
  onOpenImport,
  onOpenShortcuts,
  onLogout,
}: DesktopSidebarProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  const startedAt = activeShift?.startedAt ?? null;
  useEffect(() => {
    if (!startedAt) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);

  const navItems: readonly {
    readonly key: DesktopNavKey;
    readonly label: string;
    readonly kbd: string;
    readonly icon: React.ReactNode;
  }[] = [
    { key: 'summary', label: 'Hive', kbd: '1', icon: <TodayIcon /> },
    { key: 'shifts', label: 'Shifts', kbd: '2', icon: <ShiftsIcon /> },
    { key: 'expenses', label: 'Expenses', kbd: '3', icon: <ExpensesIcon /> },
    { key: 'analytics', label: 'Analytics', kbd: '4', icon: <DiagIcon /> },
  ];

  return (
    <aside className="desk-sidebar" aria-label="Desktop navigation">
      <div className="desk-brand">
        <img src="/icons/icon.svg?v=2" alt="" />
        <span>HiveDocket</span>
        <span className="desk-brand-tag">SixCell</span>
      </div>

      <nav className="desk-nav" aria-label="Primary views">
        {navItems.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`desk-nav-btn ${activeView === item.key ? 'active' : ''}`}
            aria-current={activeView === item.key ? 'page' : undefined}
            onClick={() => onSelectView(item.key)}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.key === 'summary' && maintenanceAttentionCount > 0 && (
              <span
                className="desk-nav-badge tabular"
                title={`${maintenanceAttentionCount} maintenance reminder(s) due`}
              >
                {maintenanceAttentionCount}
              </span>
            )}
            <span className="desk-nav-kbd">{item.kbd}</span>
          </button>
        ))}
      </nav>

      {activeShift && (
        <div className="desk-live-card" role="status" aria-live="polite">
          <div className="desk-live-head">
            <span className="desk-live-dot" aria-hidden="true" />
            <span>Live Shift</span>
            <span className="tabular" style={{ marginLeft: 'auto' }}>
              {formatElapsed(activeShift.startedAt, nowMs)}
            </span>
          </div>
          <div className="desk-live-meta tabular">
            {activeShift.startOdometer !== null
              ? `Odo ${activeShift.startOdometer}`
              : 'Odo pending'}
            {activeShift.stopsCount !== null
              ? ` · ${activeShift.stopsCount} ${activeShift.stopsCount === 1 ? 'stop' : 'stops'}`
              : ' · 0 stops'}
          </div>
          <div className="desk-live-actions">
            <button
              type="button"
              className="btn-primary"
              disabled={stopBusy}
              onClick={onAddStop}
            >
              +1 Stop
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={onGoToActiveShift}
            >
              Open
            </button>
          </div>
        </div>
      )}

      <div className="desk-sidebar-footer">
        <button
          type="button"
          className="desk-nav-btn"
          onClick={onOpenAccount}
        >
          <UserIcon />
          <span>Account & Vehicles</span>
        </button>
        <button
          type="button"
          className="desk-nav-btn"
          onClick={() => onOpenImport('shift')}
        >
          <DownloadIcon />
          <span>Import Shifts…</span>
        </button>
        <button
          type="button"
          className="desk-nav-btn"
          onClick={() => onOpenImport('expense')}
        >
          <DownloadIcon />
          <span>Import Expenses…</span>
        </button>
        <button
          type="button"
          className="desk-nav-btn"
          onClick={onOpenDiagnostics}
        >
          <DiagIcon />
          <span>Diagnostics</span>
        </button>
        <button
          type="button"
          className="desk-nav-btn"
          onClick={onOpenShortcuts}
        >
          <span style={{ width: 20, textAlign: 'center', fontFamily: 'var(--font-mono)', fontWeight: 700 }}>?</span>
          <span>Shortcuts</span>
          <span className="desk-nav-kbd">?</span>
        </button>
        <button
          type="button"
          className={`desk-nav-btn ${confirmLogout ? 'danger' : ''}`}
          onClick={onLogout}
        >
          <LogoutIcon />
          <span>{confirmLogout ? 'Confirm Sign Out' : 'Sign Out'}</span>
        </button>
      </div>
    </aside>
  );
}
