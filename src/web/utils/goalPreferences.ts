import type {
  GoalBasis,
  UpdatePreferencesInput,
  UserPreferences,
  WeekStartDay,
} from '../api/types.js';

import { readMigratedStorage, removeMigratedStorage } from './storageMigration.js';

/** Default goal and calendar preferences used before the server responds or when unset. */
export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  goalEnabled: false,
  dailyGoalCents: null,
  weeklyGoalCents: null,
  goalBasis: 'income',
  weekStartDay: 'mon',
  updatedAt: null,
};

const STORAGE_PREFIX = 'hivedocket_prefs_v1';
const LEGACY_STORAGE_PREFIX = 'gigdocket_prefs_v1';

/** Build the scoped localStorage cache key for a user's preferences. */
export function buildPreferencesKey(userId: string): string {
  return `${STORAGE_PREFIX}:${encodeURIComponent(userId)}`;
}

function buildLegacyPreferencesKey(userId: string): string {
  return `${LEGACY_STORAGE_PREFIX}:${encodeURIComponent(userId)}`;
}

/** Remove cached preferences for `userId` (e.g. on sign-out). */
export function clearCachedPreferences(userId: string): void {
  const storage = getLocalStorage();
  if (!storage || !userId) return;
  removeMigratedStorage(
    storage,
    buildPreferencesKey(userId),
    buildLegacyPreferencesKey(userId),
  );
}

/** Load cached user preferences from localStorage for instant offline hydration. */
export function loadCachedPreferences(userId: string): UserPreferences {
  const storage = getLocalStorage();
  if (!storage || !userId) return DEFAULT_USER_PREFERENCES;
  try {
    const raw = readMigratedStorage(
      storage,
      buildPreferencesKey(userId),
      buildLegacyPreferencesKey(userId),
    );
    if (!raw) return DEFAULT_USER_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    return normalizePreferences(parsed);
  } catch {
    return DEFAULT_USER_PREFERENCES;
  }
}

/** Persist a user's preferences snapshot to localStorage. */
export function saveCachedPreferences(
  userId: string,
  prefs: UserPreferences,
): void {
  const storage = getLocalStorage();
  if (!storage || !userId) return;
  try {
    storage.setItem(
      buildPreferencesKey(userId),
      JSON.stringify(normalizePreferences(prefs)),
    );
  } catch {
    // Ignore quota or private-mode errors.
  }
}

/** Merge a partial preferences update into an existing UserPreferences snapshot. */
export function mergePreferences(
  current: UserPreferences,
  patch: UpdatePreferencesInput,
): UserPreferences {
  return normalizePreferences({
    ...current,
    ...(patch.goalEnabled !== undefined ? { goalEnabled: patch.goalEnabled } : {}),
    ...(patch.dailyGoalCents !== undefined
      ? { dailyGoalCents: patch.dailyGoalCents }
      : {}),
    ...(patch.weeklyGoalCents !== undefined
      ? { weeklyGoalCents: patch.weeklyGoalCents }
      : {}),
    ...(patch.goalBasis !== undefined ? { goalBasis: patch.goalBasis } : {}),
    ...(patch.weekStartDay !== undefined
      ? { weekStartDay: patch.weekStartDay }
      : {}),
  });
}

/** Validate and normalize a partial preferences object into a safe UserPreferences value. */
export function normalizePreferences(
  input: Partial<UserPreferences> | null | undefined,
): UserPreferences {
  if (!input || typeof input !== 'object') {
    return DEFAULT_USER_PREFERENCES;
  }
  const goalBasis: GoalBasis = input.goalBasis === 'net' ? 'net' : 'income';
  const weekStartDay: WeekStartDay = input.weekStartDay === 'sun' ? 'sun' : 'mon';
  return {
    goalEnabled: Boolean(input.goalEnabled),
    dailyGoalCents: sanitizeGoalCents(input.dailyGoalCents),
    weeklyGoalCents: sanitizeGoalCents(input.weeklyGoalCents),
    goalBasis,
    weekStartDay,
    updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : null,
  };
}

function sanitizeGoalCents(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return Math.round(value);
}

function getLocalStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}
