import { computeGoalProgress } from '../../core/goals.js';
import type { PeriodSummary, UserPreferences } from '../api/types.js';
import { formatCents } from '../utils/format.js';
import { HexGoalRing } from './HexGoalRing.js';

interface EarningsGoalBarProps {
  readonly period: 'today' | 'week' | 'month' | 'ytd' | 'all';
  readonly summary: PeriodSummary;
  readonly preferences: UserPreferences;
}

/**
 * Hexagonal goal progress card displayed on both `Today` (Daily Goal) and
 * `Week` (Weekly Goal) views when enabled. Fast-returns `null` with zero
 * DOM/work when disabled or outside supported periods.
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
  const ringLabel = period === 'today' ? 'DAILY GOAL' : 'WEEKLY GOAL';
  const basisLabel = preferences.goalBasis === 'net' ? 'Net' : 'Income';

  return (
    <section
      className="surface goal-bar-card"
      aria-label={`${periodLabel} progress`}
    >
      <HexGoalRing
        label={ringLabel}
        barPercent={progress.barPercent}
        rawPercent={progress.rawPercent}
        reached={progress.reached}
      />

      <div className="goal-ring-meta">
        <div className="goal-bar-header">
          <span className="goal-bar-label">{periodLabel}</span>
          <span className={`goal-bar-basis ${progress.reached ? 'reached' : ''}`}>
            {basisLabel}
          </span>
        </div>

        <span className="goal-bar-numbers tabular">
          {formatCents(progress.currentCents)} /{' '}
          {formatCents(progress.targetCents)}
        </span>

        <span
          className={`goal-bar-status tabular ${progress.reached ? 'reached' : ''}`}
        >
          {progress.reached
            ? `Goal reached (+${formatCents(progress.overCents)})`
            : `${formatCents(progress.remainingCents)} left to reach goal`}
        </span>
      </div>
    </section>
  );
}
