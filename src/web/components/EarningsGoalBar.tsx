import { computeGoalProgress } from '../../core/goals.js';
import type { PeriodSummary, UserPreferences } from '../api/types.js';
import { formatCents } from '../utils/format.js';

interface EarningsGoalBarProps {
  readonly period: 'today' | 'week' | 'month' | 'ytd' | 'all';
  readonly summary: PeriodSummary;
  readonly preferences: UserPreferences;
}

/**
 * Quiet progress bar displayed on `Today` and `Week` views when enabled.
 * Fast-returns `null` with zero DOM/work when disabled or outside supported periods.
 */
export function EarningsGoalBar({
  period,
  summary,
  preferences,
}: EarningsGoalBarProps) {
  if (!preferences.goalEnabled) {
    return null;
  }
  if (period !== 'today' && period !== 'week') {
    return null;
  }

  const targetCents =
    period === 'today'
      ? preferences.dailyGoalCents
      : preferences.weeklyGoalCents;
  const currentCents =
    preferences.goalBasis === 'net'
      ? summary.netCents
      : summary.totalIncomeCents;

  const progress = computeGoalProgress(currentCents, targetCents);
  if (!progress) {
    return null;
  }

  const periodLabel = period === 'today' ? 'Daily Goal' : 'Weekly Goal';
  const basisLabel = preferences.goalBasis === 'net' ? 'Net' : 'Income';

  return (
    <section
      className="surface goal-bar-card"
      aria-label={`${periodLabel} progress`}
    >
      <div className="goal-bar-header">
        <span className="goal-bar-label">
          {periodLabel} · {basisLabel}
        </span>
        <span className="goal-bar-numbers tabular">
          {formatCents(progress.currentCents)} /{' '}
          {formatCents(progress.targetCents)}
        </span>
      </div>

      <div
        className="goal-bar-track"
        role="progressbar"
        aria-label={`${periodLabel} (${basisLabel})`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress.barPercent}
      >
        <div
          className={`goal-bar-fill ${progress.reached ? 'reached' : ''}`}
          style={{ width: `${progress.barPercent}%` }}
        />
      </div>

      <div className="goal-bar-footer">
        <span
          className={`goal-bar-status tabular ${progress.reached ? 'reached' : ''}`}
        >
          {progress.reached
            ? `Goal reached (+${formatCents(progress.overCents)})`
            : `${formatCents(progress.remainingCents)} left to reach goal`}
        </span>
        <span className="goal-bar-pct tabular">{progress.rawPercent}%</span>
      </div>
    </section>
  );
}
