import { useEffect, useRef, useState } from 'react';
import type {
  GoalBasis,
  UpdatePreferencesInput,
  UserPreferences,
  WeekStartDay,
} from '../api/types.js';
import { formatCents, parseDollarsToCents } from '../utils/format.js';

const MAX_GOAL_CENTS = 100_000_000;
const SAVE_DEBOUNCE_MS = 450;

interface EarningsGoalSettingsCardProps {
  readonly preferences: UserPreferences;
  readonly onUpdate: (patch: UpdatePreferencesInput) => void;
  readonly embedded?: boolean;
}

/**
 * Quiet toggle card for configuring optional daily / 7-day earnings goals.
 * When `embedded` is true, renders body content without an outer `.surface` wrapper.
 */
export function EarningsGoalSettingsCard({
  preferences,
  onUpdate,
  embedded = false,
}: EarningsGoalSettingsCardProps) {
  const [dailyInput, setDailyInput] = useState(() =>
    formatTargetInput(preferences.dailyGoalCents),
  );
  const [weeklyInput, setWeeklyInput] = useState(() =>
    formatTargetInput(preferences.weeklyGoalCents),
  );
  const [dailyError, setDailyError] = useState<string | null>(null);
  const [weeklyError, setWeeklyError] = useState<string | null>(null);

  const dailyFocusedRef = useRef(false);
  const weeklyFocusedRef = useRef(false);
  const dailyTimerRef = useRef<number | null>(null);
  const weeklyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!dailyFocusedRef.current) {
      setDailyInput(formatTargetInput(preferences.dailyGoalCents));
      setDailyError(null);
    }
  }, [preferences.dailyGoalCents]);

  useEffect(() => {
    if (!weeklyFocusedRef.current) {
      setWeeklyInput(formatTargetInput(preferences.weeklyGoalCents));
      setWeeklyError(null);
    }
  }, [preferences.weeklyGoalCents]);

  useEffect(() => {
    return () => {
      if (dailyTimerRef.current !== null) {
        window.clearTimeout(dailyTimerRef.current);
      }
      if (weeklyTimerRef.current !== null) {
        window.clearTimeout(weeklyTimerRef.current);
      }
    };
  }, []);

  function commitTarget(field: 'daily' | 'weekly', raw: string) {
    const trimmed = raw.trim();
    const setError = field === 'daily' ? setDailyError : setWeeklyError;
    const key = field === 'daily' ? 'dailyGoalCents' : 'weeklyGoalCents';
    const current =
      field === 'daily'
        ? preferences.dailyGoalCents
        : preferences.weeklyGoalCents;

    if (trimmed === '') {
      setError(null);
      if (current !== null) {
        onUpdate({ [key]: null });
      }
      return;
    }

    const cents = parseDollarsToCents(trimmed);
    if (cents === null || cents > MAX_GOAL_CENTS) {
      setError('Enter a valid amount ($0 to $1,000,000).');
      return;
    }

    setError(null);
    if (cents !== current) {
      onUpdate({ [key]: cents });
    }
  }

  function scheduleCommit(field: 'daily' | 'weekly', raw: string) {
    const timerRef = field === 'daily' ? dailyTimerRef : weeklyTimerRef;
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      commitTarget(field, raw);
    }, SAVE_DEBOUNCE_MS);
  }

  function flushCommit(field: 'daily' | 'weekly', raw: string) {
    const timerRef = field === 'daily' ? dailyTimerRef : weeklyTimerRef;
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    commitTarget(field, raw);
  }

  const subtitle = preferences.goalEnabled
    ? buildEarningsGoalSummary(preferences)
    : 'Optional daily / weekly target bar (off by default)';

  const content = (
    <>
      <div className="goal-basis-row" style={{ marginBottom: 12, paddingBottom: 12, borderBottom: 'var(--hairline-width) solid var(--hairline)' }}>
        <div>
          <div className="row-title">Work Week</div>
          <div className="row-sub">
            {preferences.weekStartDay === 'sun' ? 'Sun–Sat' : 'Mon–Sun'} weekly views
          </div>
        </div>
        <div
          className="insights-chips"
          role="group"
          aria-label="Work week start day"
        >
          {(['mon', 'sun'] as readonly WeekStartDay[]).map((day) => (
            <button
              key={day}
              type="button"
              aria-pressed={preferences.weekStartDay === day}
              className={`insights-chip ${preferences.weekStartDay === day ? 'active' : ''}`}
              onClick={() => onUpdate({ weekStartDay: day })}
            >
              {day === 'mon' ? 'Mon–Sun' : 'Sun–Sat'}
            </button>
          ))}
        </div>
      </div>

      <div className="irs-row">
        <div>
          <div className="row-title">
            {embedded ? 'Enable Goal Bar' : 'Earnings Goal'}
          </div>
          <div className="row-sub tabular">{subtitle}</div>
        </div>
        <label className="ios-switch" aria-label="Enable earnings goal bar">
          <input
            type="checkbox"
            checked={preferences.goalEnabled}
            onChange={(e) => onUpdate({ goalEnabled: e.target.checked })}
          />
          <span className="ios-switch-track" aria-hidden="true" />
        </label>
      </div>

      {preferences.goalEnabled && (
        <div className="goal-settings-body">
          <div className="form-row-2">
            <div className="field">
              <label htmlFor="goal-daily-input">Daily Target ($)</label>
              <input
                id="goal-daily-input"
                className="tabular"
                type="text"
                inputMode="decimal"
                placeholder="e.g. 200"
                value={dailyInput}
                onFocus={() => {
                  dailyFocusedRef.current = true;
                }}
                onChange={(e) => {
                  setDailyInput(e.target.value);
                  scheduleCommit('daily', e.target.value);
                }}
                onBlur={(e) => {
                  dailyFocusedRef.current = false;
                  flushCommit('daily', e.target.value);
                }}
              />
            </div>

            <div className="field">
              <label htmlFor="goal-weekly-input">Weekly Target ($)</label>
              <input
                id="goal-weekly-input"
                className="tabular"
                type="text"
                inputMode="decimal"
                placeholder="e.g. 1000"
                value={weeklyInput}
                onFocus={() => {
                  weeklyFocusedRef.current = true;
                }}
                onChange={(e) => {
                  setWeeklyInput(e.target.value);
                  scheduleCommit('weekly', e.target.value);
                }}
                onBlur={(e) => {
                  weeklyFocusedRef.current = false;
                  flushCommit('weekly', e.target.value);
                }}
              />
            </div>
          </div>

          {(dailyError || weeklyError) && (
            <p className="goal-settings-error" role="alert">
              {dailyError ?? weeklyError}
            </p>
          )}

          <div className="goal-basis-row">
            <span className="row-sub">Measure Against</span>
            <div
              className="insights-chips"
              role="group"
              aria-label="Earnings goal basis"
            >
              {(['income', 'net'] as readonly GoalBasis[]).map((basis) => (
                <button
                  key={basis}
                  type="button"
                  aria-pressed={preferences.goalBasis === basis}
                  className={`insights-chip ${preferences.goalBasis === basis ? 'active' : ''}`}
                  onClick={() => onUpdate({ goalBasis: basis })}
                >
                  {basis === 'income' ? 'Total Income' : 'Net'}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );

  if (embedded) {
    return <div>{content}</div>;
  }

  return <section className="surface">{content}</section>;
}

/** Formats a short human-readable summary of configured earnings goals. */
export function buildEarningsGoalSummary(prefs: UserPreferences): string {
  if (!prefs.goalEnabled) {
    return 'Off';
  }
  const parts: string[] = [];
  if (prefs.dailyGoalCents !== null && prefs.dailyGoalCents > 0) {
    parts.push(`${formatCents(prefs.dailyGoalCents)}/day`);
  }
  if (prefs.weeklyGoalCents !== null && prefs.weeklyGoalCents > 0) {
    parts.push(`${formatCents(prefs.weeklyGoalCents)}/wk`);
  }
  if (parts.length === 0) {
    return 'Set a daily or weekly target below';
  }
  return `${parts.join(' · ')} (${prefs.goalBasis === 'net' ? 'Net' : 'Income'})`;
}

function formatTargetInput(cents: number | null): string {
  if (cents === null || cents <= 0) return '';
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}
