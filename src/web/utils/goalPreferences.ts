import type {
  GoalBasis,
  GoalProgress,
  UpdatePreferencesInput,
  UserPreferences,
} from '../api/types.js';

/** Default goal preferences used before the server responds or when unset. */
export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  goalEnabled: false,
  dailyGoalCents: null,
  weeklyGoalCents: null,
  goalBasis: 'income',
  updatedAt: null,
};

const STORAGE_PREFIX = 'gigdocket_prefs_v1';

/** Build the scoped localStorage cache key for a user's preferences. */
export function buildPreferencesKey(userId: string): string {
  return `${STORAGE_PREFIX}:${encodeURIComponent(userId)}`;
}

/** Remove cached preferences for `userId` (e.g. on sign-out). */
export function clearCachedPreferences(userId: string): void {
  const storage = getLocalStorage();
  if (!storage || !userId) return;
  try {
    storage.removeItem(buildPreferencesKey(userId));
  } catch {
    // Ignore storage removal errors in restricted environments.
  }
}

/** Load cached user preferences from localStorage for instant offline hydration. */
export function loadCachedPreferences(userId: string): UserPreferences {
  const storage = getLocalStorage();
  if (!storage || !userId) return DEFAULT_USER_PREFERENCES;
  try {
    const raw = storage.getItem(buildPreferencesKey(userId));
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
  });
}

/** Compute clamped progress bar metrics for an earnings goal. */
export function computeGoalProgress(
  currentCents: number,
  targetCents: number | null,
): GoalProgress | null {
  if (targetCents === null || !Number.isFinite(targetCents) || targetCents <= 0) {
    return null;
  }
  const safeCurrent = Number.isFinite(currentCents) ? Math.max(0, currentCents) : 0;
  const safeTarget = Math.round(targetCents);
  const rawPercent = (safeCurrent / safeTarget) * 100;
  const barPercent = Math.min(100, Math.max(0, rawPercent));
  const remainingCents = Math.max(0, safeTarget - safeCurrent);
  const overCents = Math.max(0, safeCurrent - safeTarget);
  return {
    currentCents: Math.round(safeCurrent),
    targetCents: safeTarget,
    rawPercent: Math.round(rawPercent * 10) / 10,
    barPercent: Math.round(barPercent * 10) / 10,
    remainingCents: Math.round(remainingCents),
    overCents: Math.round(overCents),
    reached: safeCurrent >= safeTarget,
  };
}

/** Validate and normalize a partial preferences object into a safe UserPreferences value. */
export function normalizePreferences(
  input: Partial<UserPreferences> | null | undefined,
): UserPreferences {
  if (!input || typeof input !== 'object') {
    return DEFAULT_USER_PREFERENCES;
  }
  const goalBasis: GoalBasis = input.goalBasis === 'net' ? 'net' : 'income';
  return {
    goalEnabled: Boolean(input.goalEnabled),
    dailyGoalCents: sanitizeGoalCents(input.dailyGoalCents),
    weeklyGoalCents: sanitizeGoalCents(input.weeklyGoalCents),
    goalBasis,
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
