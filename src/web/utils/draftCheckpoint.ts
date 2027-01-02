import { readMigratedStorage, removeMigratedStorage } from './storageMigration.js';

/** Envelope persisted in localStorage for an unsaved form draft. */
export interface DraftCheckpoint<T> {
  readonly scope: string;
  readonly savedAt: number;
  readonly data: T;
}

const STORAGE_PREFIX = 'hivedocket_draft_v1';
const LEGACY_STORAGE_PREFIX = 'gigdocket_draft_v1';
const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Build the scoped localStorage key for a user and form scope. */
export function buildDraftKey(userId: string, scope: string): string {
  return `${STORAGE_PREFIX}:${encodeURIComponent(userId)}:${encodeURIComponent(scope)}`;
}

function buildLegacyDraftKey(userId: string, scope: string): string {
  return `${LEGACY_STORAGE_PREFIX}:${encodeURIComponent(userId)}:${encodeURIComponent(scope)}`;
}

/** Save a form draft checkpoint to localStorage. Silently ignores quota/privacy failures. */
export function saveDraft<T>(userId: string, scope: string, data: T): void {
  const storage = getLocalStorage();
  if (!storage || !userId || !scope) return;
  const payload: DraftCheckpoint<T> = {
    scope,
    savedAt: Date.now(),
    data,
  };
  try {
    storage.setItem(buildDraftKey(userId, scope), JSON.stringify(payload));
  } catch {
    // Storage may be unavailable or full in private browsing contexts.
  }
}

/** Load a non-expired draft checkpoint, returning `null` if missing, invalid, or stale. */
export function loadDraft<T>(
  userId: string,
  scope: string,
  maxAgeMs: number = DEFAULT_MAX_AGE_MS,
): DraftCheckpoint<T> | null {
  const storage = getLocalStorage();
  if (!storage || !userId || !scope) return null;
  const raw = readMigratedStorage(
    storage,
    buildDraftKey(userId, scope),
    buildLegacyDraftKey(userId, scope),
  );
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<DraftCheckpoint<T>>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.savedAt !== 'number' ||
      !Number.isFinite(parsed.savedAt) ||
      !('data' in parsed) ||
      parsed.data === undefined
    ) {
      clearDraft(userId, scope);
      return null;
    }

    if (Date.now() - parsed.savedAt > maxAgeMs) {
      clearDraft(userId, scope);
      return null;
    }

    return {
      scope,
      savedAt: parsed.savedAt,
      data: parsed.data,
    };
  } catch {
    clearDraft(userId, scope);
    return null;
  }
}

/** Remove a saved draft checkpoint for a specific user and scope. */
export function clearDraft(userId: string, scope: string): void {
  const storage = getLocalStorage();
  if (!storage || !userId || !scope) return;
  removeMigratedStorage(
    storage,
    buildDraftKey(userId, scope),
    buildLegacyDraftKey(userId, scope),
  );
}

/** Remove all saved draft checkpoints belonging to a user (e.g. on sign-out). */
export function clearUserDrafts(userId: string): void {
  const storage = getLocalStorage();
  if (!storage || !userId) return;
  const encodedUser = encodeURIComponent(userId);
  const prefixes = [
    `${STORAGE_PREFIX}:${encodedUser}:`,
    `${LEGACY_STORAGE_PREFIX}:${encodedUser}:`,
  ];
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key !== null && prefixes.some((prefix) => key.startsWith(prefix))) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      storage.removeItem(key);
    }
  } catch {
    // Ignore storage iteration/removal errors.
  }
}

/** Format a Unix millisecond timestamp as a short relative age string (e.g. `"5m ago"`). */
export function formatDraftAge(savedAtMs: number, nowMs: number = Date.now()): string {
  const deltaSec = Math.max(0, Math.floor((nowMs - savedAtMs) / 1000));
  if (deltaSec < 60) return 'just now';
  const deltaMin = Math.floor(deltaSec / 60);
  if (deltaMin < 60) return `${deltaMin}m ago`;
  const deltaHr = Math.floor(deltaMin / 60);
  if (deltaHr < 24) return `${deltaHr}h ago`;
  const deltaDays = Math.floor(deltaHr / 24);
  return `${deltaDays}d ago`;
}

function getLocalStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}
