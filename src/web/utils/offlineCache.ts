import type { ActiveShift, Expense, PeriodSummary, Shift } from '../api/types.js';

import { readMigratedStorage, removeMigratedStorage } from './storageMigration.js';

const ACTIVE_SHIFT_PREFIX = 'hivedocket_active_shift_v1:';
const LEGACY_ACTIVE_SHIFT_PREFIX = 'gigdocket_active_shift_v1:';
const TODAY_CACHE_PREFIX = 'hivedocket_today_cache_v1:';
const LEGACY_TODAY_CACHE_PREFIX = 'gigdocket_today_cache_v1:';

/** Cached snapshot of a Today tab period view for cold-offline resilience. */
export interface CachedPeriodView {
  readonly summary: PeriodSummary;
  readonly shifts: readonly Shift[];
  readonly expenses: readonly Expense[];
  readonly cachedAt: number;
}

/** Persist the user's last known active shift in localStorage for cold offline launches. */
export function saveCachedActiveShift(userId: string, shift: ActiveShift | null): void {
  const storage = getStorage();
  if (!storage || !userId) return;
  const key = buildActiveShiftKey(userId);
  try {
    if (shift === null) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, JSON.stringify(shift));
    }
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

/** Load the user's cached active shift from localStorage, returning `null` if absent/corrupt. */
export function loadCachedActiveShift(userId: string): ActiveShift | null {
  const storage = getStorage();
  if (!storage || !userId) return null;
  try {
    const raw = readMigratedStorage(
      storage,
      buildActiveShiftKey(userId),
      buildLegacyActiveShiftKey(userId),
    );
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveShift>;
    if (
      !parsed ||
      typeof parsed.id !== 'string' ||
      typeof parsed.userId !== 'string' ||
      typeof parsed.startedAt !== 'string' ||
      (parsed.startOdometer !== null && typeof parsed.startOdometer !== 'number')
    ) {
      return null;
    }
    return {
      id: parsed.id,
      userId: parsed.userId,
      startOdometer: parsed.startOdometer,
      stopsCount:
        typeof parsed.stopsCount === 'number' && Number.isFinite(parsed.stopsCount)
          ? Math.round(parsed.stopsCount)
          : null,
      vehicleId: typeof parsed.vehicleId === 'string' ? parsed.vehicleId : null,
      startedAt: parsed.startedAt,
      notes: typeof parsed.notes === 'string' ? parsed.notes : '',
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : parsed.startedAt,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : parsed.startedAt,
    };
  } catch {
    return null;
  }
}

/** Clear the cached active shift for `userId` (e.g. on sign-out). */
export function clearCachedActiveShift(userId: string): void {
  const storage = getStorage();
  if (!storage || !userId) return;
  removeMigratedStorage(
    storage,
    buildActiveShiftKey(userId),
    buildLegacyActiveShiftKey(userId),
  );
}

/** Persist a Today tab period snapshot for offline fallback display. */
export function saveCachedPeriodView(
  userId: string,
  period: string,
  view: Omit<CachedPeriodView, 'cachedAt'>,
): void {
  const storage = getStorage();
  if (!storage || !userId || !period) return;
  try {
    const payload: CachedPeriodView = { ...view, cachedAt: Date.now() };
    storage.setItem(buildPeriodKey(userId, period), JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

/** Load a cached Today tab period snapshot, returning `null` if missing or malformed. */
export function loadCachedPeriodView(
  userId: string,
  period: string,
): CachedPeriodView | null {
  const storage = getStorage();
  if (!storage || !userId || !period) return null;
  try {
    const raw = readMigratedStorage(
      storage,
      buildPeriodKey(userId, period),
      buildLegacyPeriodKey(userId, period),
    );
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedPeriodView>;
    if (
      !parsed ||
      !parsed.summary ||
      !Array.isArray(parsed.shifts) ||
      !Array.isArray(parsed.expenses) ||
      typeof parsed.cachedAt !== 'number'
    ) {
      return null;
    }
    return parsed as CachedPeriodView;
  } catch {
    return null;
  }
}

/** Remove all cached Today period snapshots for `userId` (e.g. on sign-out). */
export function clearCachedPeriodViews(userId: string): void {
  const storage = getStorage();
  if (!storage || !userId) return;
  const encodedUser = encodeURIComponent(userId);
  const prefixes = [
    `${TODAY_CACHE_PREFIX}${encodedUser}:`,
    `${LEGACY_TODAY_CACHE_PREFIX}${encodedUser}:`,
  ];
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && prefixes.some((prefix) => key.startsWith(prefix))) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      storage.removeItem(key);
    }
  } catch {
    // Ignore restricted storage errors.
  }
}

function buildActiveShiftKey(userId: string): string {
  return `${ACTIVE_SHIFT_PREFIX}${encodeURIComponent(userId)}`;
}

function buildLegacyActiveShiftKey(userId: string): string {
  return `${LEGACY_ACTIVE_SHIFT_PREFIX}${encodeURIComponent(userId)}`;
}

function buildPeriodKey(userId: string, period: string): string {
  return `${TODAY_CACHE_PREFIX}${encodeURIComponent(userId)}:${encodeURIComponent(period)}`;
}

function buildLegacyPeriodKey(userId: string, period: string): string {
  return `${LEGACY_TODAY_CACHE_PREFIX}${encodeURIComponent(userId)}:${encodeURIComponent(period)}`;
}

function getStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}
