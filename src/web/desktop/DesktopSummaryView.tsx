import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type {
  CurrentOdometersSummary,
  MaintenanceEvent,
  MaintenanceStatus,
  PeriodSummary,
  UpdatePreferencesInput,
  UserPreferences,
  Vehicle,
} from '../api/types.js';
import { EarningsGoalBar } from '../components/EarningsGoalBar.js';
import { FuelEfficiencyCard } from '../components/FuelEfficiencyCard.js';
import { LoadErrorBox } from '../components/LoadErrorBox.js';
import { MaintenanceCard } from '../components/MaintenanceCard.js';
import { MonthlyTrendsCard } from '../components/MonthlyTrendsCard.js';
import { PlatformBreakdownCard } from '../components/PlatformBreakdownCard.js';
import { TodaySecondaryTools } from '../components/TodaySecondaryTools.js';
import { formatCents, formatMiles } from '../utils/format.js';
import {
  loadCachedPreferences,
  mergePreferences,
  saveCachedPreferences,
} from '../utils/goalPreferences.js';

type PeriodKey = 'today' | 'week' | 'month' | 'ytd' | 'all';

interface DesktopSummaryViewProps {
  readonly userId: string;
  readonly period: PeriodKey;
  readonly dateParams: { readonly from?: string; readonly to?: string };
  readonly refreshToken: number;
  readonly vehicles: readonly Vehicle[];
  readonly maintenanceEvents: readonly MaintenanceEvent[];
  readonly maintenanceStatuses: readonly MaintenanceStatus[];
  readonly currentOdometers: CurrentOdometersSummary;
  readonly irsEnabled: boolean;
  readonly irsRateCents: number;
  readonly onToggleIrs: (enabled: boolean) => void;
  readonly onChangeIrsRate: (rateCents: number) => void;
  readonly onOpenDiagnostics: () => void;
  readonly onShowToast: (message: string) => void;
}

/** Wide multi-column Summary dashboard reusing GigDocket's core metric cards. */
export function DesktopSummaryView({
  userId,
  period,
  dateParams,
  refreshToken,
  vehicles,
  maintenanceEvents,
  maintenanceStatuses,
  currentOdometers,
  irsEnabled,
  irsRateCents,
  onToggleIrs,
  onChangeIrsRate,
  onOpenDiagnostics,
  onShowToast,
}: DesktopSummaryViewProps) {
  const [summary, setSummary] = useState<PeriodSummary | null>(null);
  const [preferences, setPreferences] = useState<UserPreferences>(() =>
    loadCachedPreferences(userId),
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sumRes, prefRes] = await Promise.all([
        api.getSummary(dateParams),
        api.getPreferences().catch(() => null),
      ]);
      setSummary(sumRes.summary);
      if (prefRes) {
        setPreferences(prefRes.preferences);
        saveCachedPreferences(userId, prefRes.preferences);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load summary.');
    } finally {
      setLoading(false);
    }
  }, [dateParams, userId]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshToken]);

  function handleUpdatePreferences(patch: UpdatePreferencesInput) {
    setPreferences((prev) => {
      const next = mergePreferences(prev, patch);
      saveCachedPreferences(userId, next);
      return next;
    });
    void api
      .updatePreferences(patch)
      .then((res) => {
        setPreferences(res.preferences);
        saveCachedPreferences(userId, res.preferences);
      })
      .catch((err: unknown) => {
        onShowToast(err instanceof ApiError ? err.message : 'Saved locally — could not sync.');
      });
  }

  if (loading && !summary) {
    return (
      <section className="surface state-box">
        <p className="muted" style={{ margin: 0 }}>Loading summary…</p>
      </section>
    );
  }

  if (error) {
    return (
      <LoadErrorBox
        message={error}
        onRetry={() => void loadData()}
        onOpenDiagnostics={onOpenDiagnostics}
      />
    );
  }

  if (!summary) return null;

  const netTone = summary.netCents < 0 ? 'negative' : summary.netCents > 0 ? 'positive' : '';

  return (
    <>
      <div className="desk-kpi-grid">
        <div className="hero-metric">
          <div className="hero-label">Net</div>
          <div className={`hero-value tabular ${netTone}`}>{formatCents(summary.netCents)}</div>
        </div>
        <div className="hero-metric">
          <div className="hero-label">Miles</div>
          <div className="hero-value tabular">{formatMiles(summary.totalMiles)}</div>
        </div>
        <div className="hero-metric">
          <div className="hero-label">$/mi</div>
          <div className="hero-value tabular">
            {summary.dollarsPerMile === null
              ? '—'
              : formatCents(Math.round(summary.dollarsPerMile * 100))}
          </div>
        </div>
        <div className="hero-metric">
          <div className="hero-label">$/hr</div>
          <div className="hero-value tabular">
            {summary.dollarsPerHour === null
              ? '—'
              : formatCents(Math.round(summary.dollarsPerHour * 100))}
          </div>
        </div>
      </div>

      <EarningsGoalBar period={period} summary={summary} preferences={preferences} />

      <div className="desk-2col">
        <PlatformBreakdownCard platforms={summary.platforms} />
        <FuelEfficiencyCard fuel={summary.fuel} />
      </div>

      <MaintenanceCard
        events={maintenanceEvents}
        statuses={maintenanceStatuses}
        vehicles={vehicles}
        currentOdometers={currentOdometers}
        onChanged={onShowToast}
      />

      <div className="desk-2col">
        <MonthlyTrendsCard refreshToken={refreshToken} onOpenDiagnostics={onOpenDiagnostics} />
        <TodaySecondaryTools
          totalMiles={summary.totalMiles}
          refreshToken={refreshToken}
          hasPrimaryActionAbove={false}
          irsEnabled={irsEnabled}
          irsRateCents={irsRateCents}
          preferences={preferences}
          onToggleIrs={onToggleIrs}
          onChangeIrsRate={onChangeIrsRate}
          onUpdatePreferences={handleUpdatePreferences}
          onShowToast={onShowToast}
        />
      </div>
    </>
  );
}
