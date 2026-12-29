import type { DatabaseSync } from 'node:sqlite';
import type {
  GoalBasis,
  UpdatePreferencesInput,
  UserPreferences,
  WeekStartDay,
} from '../types.js';
import {
  GOAL_BASES,
  WEEK_START_DAYS,
  updatePreferencesSchema,
} from '../validation.js';
import { withTransaction } from './client.js';

const VALID_GOAL_BASES = new Set<string>(GOAL_BASES);
const VALID_WEEK_START_DAYS = new Set<string>(WEEK_START_DAYS);

/** Default preferences returned when a user has not customized goal settings yet. */
export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  goalEnabled: false,
  dailyGoalCents: null,
  weeklyGoalCents: null,
  goalBasis: 'income',
  weekStartDay: 'mon',
  updatedAt: null,
};

/** Returns persisted preferences for `userId`, or safe defaults if none exist. */
export function getUserPreferences(
  db: DatabaseSync,
  userId: string,
): UserPreferences {
  const row = db
    .prepare(
      `SELECT goal_enabled, daily_goal_cents, weekly_goal_cents, goal_basis, week_start_day, updated_at
       FROM user_preferences
       WHERE user_id = ?`,
    )
    .get(userId);

  return row ? mapPreferencesRow(row) : DEFAULT_USER_PREFERENCES;
}

/**
 * Atomically merges and persists partial preference updates scoped to `userId`.
 */
export function updateUserPreferences(
  db: DatabaseSync,
  userId: string,
  input: UpdatePreferencesInput,
): UserPreferences {
  const parsed = updatePreferencesSchema.parse(input);
  const now = new Date().toISOString();

  return withTransaction<UserPreferences>(db, () => {
    const existingRow = db
      .prepare(
        `SELECT goal_enabled, daily_goal_cents, weekly_goal_cents, goal_basis, week_start_day, updated_at
         FROM user_preferences
         WHERE user_id = ?`,
      )
      .get(userId);
    const existing = existingRow
      ? mapPreferencesRow(existingRow)
      : DEFAULT_USER_PREFERENCES;

    const next: UserPreferences = {
      goalEnabled: parsed.goalEnabled ?? existing.goalEnabled,
      dailyGoalCents:
        parsed.dailyGoalCents !== undefined
          ? parsed.dailyGoalCents
          : existing.dailyGoalCents,
      weeklyGoalCents:
        parsed.weeklyGoalCents !== undefined
          ? parsed.weeklyGoalCents
          : existing.weeklyGoalCents,
      goalBasis: parsed.goalBasis ?? existing.goalBasis,
      weekStartDay: parsed.weekStartDay ?? existing.weekStartDay,
      updatedAt: now,
    };

    db.prepare(
      `INSERT INTO user_preferences (
        user_id, goal_enabled, daily_goal_cents, weekly_goal_cents, goal_basis, week_start_day, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        goal_enabled = excluded.goal_enabled,
        daily_goal_cents = excluded.daily_goal_cents,
        weekly_goal_cents = excluded.weekly_goal_cents,
        goal_basis = excluded.goal_basis,
        week_start_day = excluded.week_start_day,
        updated_at = excluded.updated_at`,
    ).run(
      userId,
      next.goalEnabled ? 1 : 0,
      next.dailyGoalCents,
      next.weeklyGoalCents,
      next.goalBasis,
      next.weekStartDay,
      now,
    );

    return next;
  });
}

function mapPreferencesRow(row: Record<string, unknown>): UserPreferences {
  if (row.goal_enabled !== 0 && row.goal_enabled !== 1) {
    throw new Error('Invalid SQLite column "goal_enabled": expected 0 or 1');
  }
  const basisRaw = row.goal_basis;
  if (typeof basisRaw !== 'string' || !VALID_GOAL_BASES.has(basisRaw)) {
    throw new Error('Invalid SQLite column "goal_basis": expected income or net');
  }
  const weekStartRaw = row.week_start_day ?? 'mon';
  if (
    typeof weekStartRaw !== 'string' ||
    !VALID_WEEK_START_DAYS.has(weekStartRaw)
  ) {
    throw new Error('Invalid SQLite column "week_start_day": expected mon or sun');
  }
  const updatedAt = row.updated_at;
  if (typeof updatedAt !== 'string') {
    throw new Error('Invalid SQLite column "updated_at": expected string');
  }

  return {
    goalEnabled: row.goal_enabled === 1,
    dailyGoalCents: asNullableInt(row.daily_goal_cents, 'daily_goal_cents'),
    weeklyGoalCents: asNullableInt(row.weekly_goal_cents, 'weekly_goal_cents'),
    goalBasis: basisRaw as GoalBasis,
    weekStartDay: weekStartRaw as WeekStartDay,
    updatedAt,
  };
}

function asNullableInt(value: unknown, field: string): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Invalid SQLite column "${field}": expected finite number`);
  }
  return Math.round(value);
}
