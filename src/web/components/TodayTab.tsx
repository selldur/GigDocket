import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type {
  ActiveShift,
  Expense,
  PeriodSummary,
  Shift,
  UpdatePreferencesInput,
  UserPreferences,
  WeekStartDay,
} from '../api/types.js';
import {
  DEFAULT_IRS_RATE_CENTS,
  EXPENSE_CATEGORY_LABELS,
  formatCents,
  formatDuration,
  formatMiles,
  formatShiftSplitsSummary,
  startOfMonthIsoDate,
  startOfWeekIsoDate,
  startOfYearIsoDate,
  todayIsoDate,
} from '../utils/format.js';
import {
  loadCachedPreferences,
  mergePreferences,
  saveCachedPreferences,
} from '../utils/goalPreferences.js';
import {
  loadCachedPeriodView,
  saveCachedPeriodView,
} from '../utils/offlineCache.js';
import { isNetworkError } from '../utils/offlineQueue.js';
import { EarningsGoalBar } from './EarningsGoalBar.js';
import { FuelEfficiencyCard } from './FuelEfficiencyCard.js';
import { EmptyRoadIllustration } from './Icons.js';
import { LiveShiftPill } from './LiveShiftPill.js';
import { LoadErrorBox } from './LoadErrorBox.js';
import { MonthlyTrendsCard } from './MonthlyTrendsCard.js';
import { PlatformBreakdownCard } from './PlatformBreakdownCard.js';
import { TodaySecondaryTools } from './TodaySecondaryTools.js';

type PeriodKey = 'today' | 'week' | 'month' | 'ytd' | 'all';

import { readMigratedStorage } from '../utils/storageMigration.js';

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

interface TodayTabProps {
  readonly userId: string;
  readonly refreshToken: number;
  readonly activeShift: ActiveShift | null;
  readonly onGoToShifts: () => void;
  readonly onOpenDiagnostics: () => void;
  readonly onShowToast: (message: string) => void;
}

/** Primary Today dashboard tab with live shift pill, period KPIs, insights, and secondary tools. */
export function TodayTab({
  userId,
  refreshToken,
  activeShift,
  onGoToShifts,
  onOpenDiagnostics,
  onShowToast,
}: TodayTabProps) {
  const [period, setPeriod] = useState<PeriodKey>('week');
  const [summary, setSummary] = useState<PeriodSummary | null>(null);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showingCached, setShowingCached] = useState(false);
  const requestSeqRef = useRef(0);

  const [irsEnabled, setIrsEnabled] = useState(() =>
    readStorageBoolean(IRS_ENABLED_KEY, LEGACY_IRS_ENABLED_KEY),
  );
  const [irsRateCents, setIrsRateCents] = useState(() =>
    readStoragePositiveInt(IRS_RATE_KEY, LEGACY_IRS_RATE_KEY, DEFAULT_IRS_RATE_CENTS),
  );
  const [preferences, setPreferences] = useState<UserPreferences>(() =>
    loadCachedPreferences(userId),
  );

  useEffect(() => {
    setPreferences(loadCachedPreferences(userId));
    let cancelled = false;
    void api
      .getPreferences()
      .then((res) => {
        if (!cancelled) {
          setPreferences(res.preferences);
          saveCachedPreferences(userId, res.preferences);
        }
      })
      .catch(() => {
        // Retain cached local preferences when offline.
      });
    return () => {
      cancelled = true;
    };
  }, [userId, refreshToken]);

  const effectiveWeekStartDay: WeekStartDay =
    period === 'week' ? preferences.weekStartDay : 'mon';

  const loadData = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);
    const params = getPeriodParams(period, effectiveWeekStartDay);
    try {
      const [sumRes, shiftRes, expRes] = await Promise.all([
        api.getSummary(params),
        api.listShifts({ ...params, limit: 5 }),
        api.listExpenses({ ...params, limit: 5 }),
      ]);
      if (seq !== requestSeqRef.current) return;
      setSummary(sumRes.summary);
      setShifts(shiftRes.shifts);
      setExpenses(expRes.expenses);
      setShowingCached(false);
      saveCachedPeriodView(userId, period, {
        summary: sumRes.summary,
        shifts: shiftRes.shifts,
        expenses: expRes.expenses,
      });
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      if (
        isNetworkError(err) ||
        (typeof navigator !== 'undefined' && navigator.onLine === false)
      ) {
        const cached = loadCachedPeriodView(userId, period);
        if (cached) {
          setSummary(cached.summary);
          setShifts([...cached.shifts]);
          setExpenses([...cached.expenses]);
          setShowingCached(true);
          return;
        }
      }
      setShowingCached(false);
      setError(err instanceof ApiError ? err.message : 'Unable to load summary.');
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [userId, period, effectiveWeekStartDay]);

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
      .then((res) => { setPreferences(res.preferences); saveCachedPreferences(userId, res.preferences); })
      .catch((err: unknown) => {
        onShowToast(err instanceof ApiError ? err.message : 'Saved locally — could not sync goal settings.');
      });
  }

  const handleToggleIrs = (enabled: boolean) => { setIrsEnabled(enabled); writeStorageValue(IRS_ENABLED_KEY, String(enabled)); };
  const handleChangeIrsRate = (rateCents: number) => { setIrsRateCents(rateCents); writeStorageValue(IRS_RATE_KEY, String(rateCents)); };

  const netClass = summary && summary.netCents < 0 ? 'negative' : summary && summary.netCents > 0 ? 'positive' : '';
  const showInitialLoader = loading && summary === null;
  const showContent = !showInitialLoader && !error && summary !== null;
  const hasActivity = summary !== null && (summary.shiftCount > 0 || summary.expenseCount > 0);

  return (
    <>
      {activeShift && (
        <LiveShiftPill activeShift={activeShift} onEndShift={onGoToShifts} />
      )}

      <div className="segmented" role="group" aria-label="Time Period">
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

      {showInitialLoader && (
        <section className="surface state-box" aria-live="polite">
          <p className="muted" style={{ margin: 0 }}>
            Loading summary…
          </p>
        </section>
      )}

      {!showInitialLoader && error && (
        <LoadErrorBox
          message={error}
          onRetry={() => void loadData()}
          onOpenDiagnostics={onOpenDiagnostics}
        />
      )}

      {showingCached && showContent && (
        <div className="warning-banner" role="status">
          Showing last cached summary while offline.
        </div>
      )}

      {showContent && summary && (
        <>
          {!hasActivity ? (() => {
            const emptyCopy = getEmptyPeriodCopy(period);
            return (
              <section className="surface state-box">
                <EmptyRoadIllustration />
                <div style={{ fontWeight: 600 }}>{emptyCopy.title}</div>
                <p className="muted" style={{ margin: 0 }}>
                  {emptyCopy.body}
                </p>
                <button
                  type="button"
                  className={activeShift ? 'btn-secondary' : 'btn-primary'}
                  onClick={onGoToShifts}
                >
                  {emptyCopy.cta}
                </button>
              </section>
            );
          })() : (
            <div className="hero-grid">
              <HeroMetric label="Net" value={formatCents(summary.netCents)} tone={netClass} />
              <HeroMetric label="Miles" value={formatMiles(summary.totalMiles)} />
              <HeroMetric
                label="$/mi"
                value={summary.dollarsPerMile === null ? '—' : formatCents(Math.round(summary.dollarsPerMile * 100))}
              />
              <HeroMetric
                label="$/hr"
                value={summary.dollarsPerHour === null ? '—' : formatCents(Math.round(summary.dollarsPerHour * 100))}
              />
            </div>
          )}

          <EarningsGoalBar period={period} summary={summary} preferences={preferences} />

          {hasActivity && (
            <>
              <section className="surface">
                <div className="hero-label" style={{ marginBottom: 0 }}>
                  Breakdown ({summary.shiftCount} {summary.shiftCount === 1 ? 'shift' : 'shifts'} ·{' '}
                  {summary.expenseCount} {summary.expenseCount === 1 ? 'expense' : 'expenses'})
                </div>
                <div className="breakdown-grid">
                  <BreakdownMetric label="Gross" value={formatCents(summary.grossCents)} />
                  <BreakdownMetric label="Tips" value={formatCents(summary.tipsCents)} />
                  <BreakdownMetric label="Expenses" value={formatCents(summary.expensesCents)} />
                </div>
              </section>

              <PlatformBreakdownCard platforms={summary.platforms} />
              <FuelEfficiencyCard fuel={summary.fuel} />
            </>
          )}

          <MonthlyTrendsCard refreshToken={refreshToken} onOpenDiagnostics={onOpenDiagnostics} />

          <TodaySecondaryTools
            totalMiles={summary.totalMiles}
            refreshToken={refreshToken}
            hasPrimaryActionAbove={Boolean(activeShift)}
            irsEnabled={irsEnabled}
            irsRateCents={irsRateCents}
            preferences={preferences}
            onToggleIrs={handleToggleIrs}
            onChangeIrsRate={handleChangeIrsRate}
            onUpdatePreferences={handleUpdatePreferences}
            onShowToast={onShowToast}
          />

          {hasActivity && <RecentActivity shifts={shifts} expenses={expenses} />}
        </>
      )}
    </>
  );
}

function HeroMetric({ label, value, tone = '' }: { readonly label: string; readonly value: string; readonly tone?: string }) {
  return (
    <div className="hero-metric">
      <div className="hero-label">{label}</div>
      <div className={`hero-value tabular ${tone}`}>{value}</div>
    </div>
  );
}

function BreakdownMetric({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="breakdown-item">
      <div className="hero-label">{label}</div>
      <div className="breakdown-val tabular">{value}</div>
    </div>
  );
}

function RecentActivity({ shifts, expenses }: { readonly shifts: readonly Shift[]; readonly expenses: readonly Expense[] }) {
  return (
    <>
      {shifts.length > 0 && (
        <div>
          <h2 className="section-title">Recent Shifts</h2>
          <div className="list-group">
            {shifts.map((shift) => {
              const miles = shift.endOdometer - shift.startOdometer;
              const total = shift.grossCents + shift.tipsCents;
              return (
                <div className="list-row" key={shift.id}>
                  <div className="row-main">
                    <div className="row-title">{shift.platform}</div>
                    <div className="row-sub tabular">
                      {shift.shiftDate} · {formatMiles(miles)} mi
                      {shift.durationMinutes !== null ? ` · ${formatDuration(shift.durationMinutes)}` : ''}
                      {shift.stopsCount !== null ? ` · ${shift.stopsCount} ${shift.stopsCount === 1 ? 'stop' : 'stops'}` : ''}
                      {shift.splits && shift.splits.length > 0 ? ` · ${formatShiftSplitsSummary(shift.splits)}` : ''}
                      {shift.notes ? ` · ${shift.notes}` : ''}
                    </div>
                  </div>
                  <div className="row-amount positive tabular">{formatCents(total)}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {expenses.length > 0 && (
        <div>
          <h2 className="section-title">Recent Expenses</h2>
          <div className="list-group">
            {expenses.map((expense) => (
              <div className="list-row" key={expense.id}>
                <div className="row-main">
                  <div className="row-title">{EXPENSE_CATEGORY_LABELS[expense.category]}</div>
                  <div className="row-sub">
                    {expense.expenseDate}
                    {expense.notes ? ` · ${expense.notes}` : ''}
                  </div>
                </div>
                <div className="row-amount negative tabular">−{formatCents(expense.amountCents)}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function getEmptyPeriodCopy(period: PeriodKey): {
  readonly title: string;
  readonly body: string;
  readonly cta: string;
} {
  if (period === 'today') {
    return {
      title: 'No activity today',
      body: 'Start or log a shift today to see your daily net earnings and $/mi.',
      cta: 'Log a Shift',
    };
  }
  if (period === 'week') {
    return {
      title: 'No activity this week',
      body: 'Log a shift this week to see your weekly net earnings and $/mi.',
      cta: 'Log a Shift',
    };
  }
  if (period === 'month') {
    return {
      title: 'No activity this month',
      body: 'Log a shift this month to see your monthly net earnings and $/mi.',
      cta: 'Log a Shift',
    };
  }
  if (period === 'ytd') {
    return {
      title: 'No activity this year',
      body: 'Log a shift this year to see your year-to-date net earnings and $/mi.',
      cta: 'Log a Shift',
    };
  }
  return {
    title: 'No activity yet',
    body: 'Log your first shift with start and end odometer readings to see real net earnings and $/mi.',
    cta: 'Log First Shift',
  };
}

function getPeriodParams(
  period: PeriodKey,
  weekStartDay: WeekStartDay,
): { from?: string; to?: string } {
  const today = todayIsoDate();
  if (period === 'today') return { from: today, to: today };
  if (period === 'week') return { from: startOfWeekIsoDate(weekStartDay), to: today };
  if (period === 'month') return { from: startOfMonthIsoDate(), to: today };
  if (period === 'ytd') return { from: startOfYearIsoDate(), to: today };
  return {};
}

function readStorageBoolean(key: string, legacyKey: string): boolean {
  try {
    return readMigratedStorage(window.localStorage, key, legacyKey) === 'true';
  } catch {
    return false;
  }
}

function readStoragePositiveInt(
  key: string,
  legacyKey: string,
  fallback: number,
): number {
  try {
    const saved = Number(readMigratedStorage(window.localStorage, key, legacyKey));
    return Number.isInteger(saved) && saved > 0 ? saved : fallback;
  } catch {
    return fallback;
  }
}

function writeStorageValue(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-browsing errors.
  }
}
