import { ApiError } from '../api/client.js';
import type {
  ActiveShift,
  EndShiftPayload,
  NewExpensePayload,
  NewShiftPayload,
  PublicUser,
  StartShiftPayload,
  UpdateActiveShiftPayload,
} from '../api/types.js';

import { readMigratedStorage, removeMigratedStorage } from './storageMigration.js';

/** IndexedDB database metadata for HiveDocket offline queue (`gigdocket_offline_v1` migrated once). */
export const OFFLINE_DB_NAME = 'hivedocket_offline_v1';
export const LEGACY_OFFLINE_DB_NAME = 'gigdocket_offline_v1';
export const OFFLINE_DB_VERSION = 1;
export const OFFLINE_STORE_NAME = 'queue';
export const OFFLINE_USER_INDEX = 'by_user';
export const OFFLINE_SHIFT_ID_PREFIX = 'offline-start-';

const USER_HINT_KEY = 'hivedocket_offline_user_hint_v1';
const LEGACY_USER_HINT_KEY = 'gigdocket_offline_user_hint_v1';
const IDB_MIGRATED_FLAG = 'hivedocket_idb_migrated_v1';
let legacyMigrationPromise: Promise<void> | null = null;

interface BaseQueueItem {
  readonly id: string;
  readonly userId: string;
  readonly createdAt: number;
  readonly lastError: string | null;
}

export interface OfflineCreateShiftItem extends BaseQueueItem {
  readonly kind: 'create_shift';
  readonly payload: NewShiftPayload;
}

export interface OfflineCreateExpenseItem extends BaseQueueItem {
  readonly kind: 'create_expense';
  readonly payload: NewExpensePayload;
  readonly receiptBlob?: Blob;
  readonly receiptName?: string;
  readonly syncedExpenseId?: string;
}

export interface OfflineStartShiftItem extends BaseQueueItem {
  readonly kind: 'start_shift';
  readonly payload: StartShiftPayload;
}

export interface OfflineEndShiftItem extends BaseQueueItem {
  readonly kind: 'end_shift';
  readonly activeShiftId: string;
  readonly payload: EndShiftPayload;
}

export interface OfflineUpdateActiveShiftItem extends BaseQueueItem {
  readonly kind: 'update_active_shift';
  readonly activeShiftId: string;
  readonly payload: UpdateActiveShiftPayload;
}

export interface OfflineCancelShiftItem extends BaseQueueItem {
  readonly kind: 'cancel_shift';
  readonly activeShiftId: string;
}

/** Discriminated union of all offline mutations persisted in IndexedDB. */
export type OfflineQueueItem =
  | OfflineCreateShiftItem
  | OfflineCreateExpenseItem
  | OfflineStartShiftItem
  | OfflineEndShiftItem
  | OfflineUpdateActiveShiftItem
  | OfflineCancelShiftItem;

/** Storage interface implemented by the IndexedDB queue adapter. */
export interface OfflineQueueStorage {
  put(item: OfflineQueueItem): Promise<void>;
  list(userId: string): Promise<OfflineQueueItem[]>;
  remove(id: string): Promise<void>;
  clearUser(userId: string): Promise<void>;
}

/** Generate a unique client-side offline queue item identifier. */
export function generateOfflineId(prefix = 'offline-'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}${Date.now()}-${rand}`;
}

/** Return true if an active shift ID represents a locally queued offline start. */
export function isLocalOfflineShiftId(id: string): boolean {
  return id.startsWith(OFFLINE_SHIFT_ID_PREFIX);
}

/** Return true if a fetch error is a transient network outage safe to queue offline. */
export function isNetworkError(err: unknown): boolean {
  if (err instanceof ApiError) return false;
  if (err instanceof TypeError) return true;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return false;
}

function applyActiveShiftUpdates(
  base: ActiveShift,
  queue: readonly OfflineQueueItem[],
  userId: string,
): ActiveShift {
  let startOdometer = base.startOdometer;
  let stopsCount = base.stopsCount;

  for (const item of queue) {
    if (
      item.userId !== userId ||
      item.kind !== 'update_active_shift' ||
      item.activeShiftId !== base.id
    ) {
      continue;
    }
    if (item.payload.startOdometer !== undefined) {
      startOdometer = item.payload.startOdometer;
    }
    if (item.payload.stopsCount !== undefined) {
      stopsCount = item.payload.stopsCount;
    } else if (item.payload.stopsDelta !== undefined) {
      stopsCount = Math.max(
        0,
        Math.min(10_000, (stopsCount ?? 0) + item.payload.stopsDelta),
      );
    }
  }

  return startOdometer === base.startOdometer && stopsCount === base.stopsCount
    ? base
    : { ...base, startOdometer, stopsCount };
}

/**
 * Derive the effective active shift by overlaying queued offline `start_shift`,
 * `update_active_shift`, and terminal items on top of the last known server shift.
 */
export function deriveEffectiveActiveShift(
  serverActiveShift: ActiveShift | null,
  queue: readonly OfflineQueueItem[],
  userId: string,
): ActiveShift | null {
  const localStart = queue.find(
    (item): item is OfflineStartShiftItem =>
      item.userId === userId && item.kind === 'start_shift',
  );
  if (localStart) {
    const startedAt =
      localStart.payload.startedAt ?? new Date(localStart.createdAt).toISOString();
    const base: ActiveShift = {
      id: localStart.id,
      userId,
      startOdometer: localStart.payload.startOdometer ?? null,
      stopsCount: localStart.payload.stopsCount ?? null,
      vehicleId: localStart.payload.vehicleId ?? null,
      startedAt,
      notes: localStart.payload.notes ?? '',
      createdAt: startedAt,
      updatedAt: startedAt,
    };
    return applyActiveShiftUpdates(base, queue, userId);
  }

  if (serverActiveShift) {
    const hasQueuedTerminal = queue.some(
      (item) =>
        item.userId === userId &&
        (item.kind === 'end_shift' || item.kind === 'cancel_shift') &&
        item.activeShiftId === serverActiveShift.id,
    );
    if (hasQueuedTerminal) {
      return null;
    }

    return applyActiveShiftUpdates(serverActiveShift, queue, userId);
  }

  return serverActiveShift;
}

/**
 * One-time guarded migration from legacy `gigdocket_offline_v1` into
 * `hivedocket_offline_v1`. Uses `indexedDB.databases()` when available so we
 * never accidentally create an empty legacy database.
 */
async function migrateLegacyOfflineDbIfNeeded(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    if (typeof window !== 'undefined' && window.localStorage.getItem(IDB_MIGRATED_FLAG) === '1') {
      return;
    }
  } catch {
    // Proceed without persistent flag in restricted contexts.
  }

  try {
    if (typeof indexedDB.databases === 'function') {
      const existing = await indexedDB.databases();
      const hasLegacy = existing.some((entry) => entry.name === LEGACY_OFFLINE_DB_NAME);
      if (!hasLegacy) {
        markLegacyIdbMigrated();
        return;
      }
    } else {
      // Without indexedDB.databases(), avoid creating a phantom legacy DB.
      markLegacyIdbMigrated();
      return;
    }

    const legacyDb = await openDbByName(LEGACY_OFFLINE_DB_NAME);
    let legacyItems: OfflineQueueItem[] = [];
    try {
      legacyItems = await new Promise<OfflineQueueItem[]>((resolve, reject) => {
        if (!legacyDb.objectStoreNames.contains(OFFLINE_STORE_NAME)) {
          resolve([]);
          return;
        }
        const tx = legacyDb.transaction(OFFLINE_STORE_NAME, 'readonly');
        const req = tx.objectStore(OFFLINE_STORE_NAME).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as OfflineQueueItem[]) : []);
        req.onerror = () => reject(req.error ?? new Error('Failed to read legacy offline queue.'));
      });
    } finally {
      legacyDb.close();
    }

    if (legacyItems.length > 0) {
      const newDb = await openDbByName(OFFLINE_DB_NAME);
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = newDb.transaction(OFFLINE_STORE_NAME, 'readwrite');
          const store = tx.objectStore(OFFLINE_STORE_NAME);
          for (const item of legacyItems) {
            store.put(item);
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('Failed to migrate offline queue items.'));
          tx.onabort = () => reject(tx.error ?? new Error('Offline queue migration aborted.'));
        });
      } finally {
        newDb.close();
      }
    }

    indexedDB.deleteDatabase(LEGACY_OFFLINE_DB_NAME);
    markLegacyIdbMigrated();
  } catch {
    // Best-effort migration: never block current queue operations.
  }
}

function markLegacyIdbMigrated(): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(IDB_MIGRATED_FLAG, '1');
    }
  } catch {
    // Ignore storage errors.
  }
}

function openDbByName(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, OFFLINE_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(OFFLINE_STORE_NAME)) {
        const store = db.createObjectStore(OFFLINE_STORE_NAME, { keyPath: 'id' });
        store.createIndex(OFFLINE_USER_INDEX, 'userId', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Failed to open offline queue database.'));
  });
}

/** Open the `hivedocket_offline_v1` IndexedDB database (migrating legacy queue items once). */
export async function openOfflineDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    throw new Error('IndexedDB is not available in this environment.');
  }
  if (!legacyMigrationPromise) {
    legacyMigrationPromise = migrateLegacyOfflineDbIfNeeded();
  }
  await legacyMigrationPromise;
  return openDbByName(OFFLINE_DB_NAME);
}

/** Default IndexedDB-backed offline queue storage adapter. */
export const defaultOfflineQueueStorage: OfflineQueueStorage = {
  async put(item: OfflineQueueItem): Promise<void> {
    const db = await openOfflineDb();
    try {
      await runTx(db, 'readwrite', (store) => store.put(item));
    } finally {
      db.close();
    }
  },

  async list(userId: string): Promise<OfflineQueueItem[]> {
    const db = await openOfflineDb();
    try {
      return await new Promise<OfflineQueueItem[]>((resolve, reject) => {
        const tx = db.transaction(OFFLINE_STORE_NAME, 'readonly');
        const store = tx.objectStore(OFFLINE_STORE_NAME);
        const index = store.index(OFFLINE_USER_INDEX);
        const request = index.getAll(IDBKeyRange.only(userId));
        request.onsuccess = () => {
          const rows = Array.isArray(request.result)
            ? (request.result as OfflineQueueItem[])
            : [];
          rows.sort((a, b) => a.createdAt - b.createdAt);
          resolve(rows);
        };
        request.onerror = () =>
          reject(request.error ?? new Error('Failed to list offline queue.'));
      });
    } finally {
      db.close();
    }
  },

  async remove(id: string): Promise<void> {
    const db = await openOfflineDb();
    try {
      await runTx(db, 'readwrite', (store) => store.delete(id));
    } finally {
      db.close();
    }
  },

  async clearUser(userId: string): Promise<void> {
    const db = await openOfflineDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(OFFLINE_STORE_NAME, 'readwrite');
        const store = tx.objectStore(OFFLINE_STORE_NAME);
        const index = store.index(OFFLINE_USER_INDEX);
        const keysReq = index.getAllKeys(IDBKeyRange.only(userId));
        keysReq.onsuccess = () => {
          const keys = Array.isArray(keysReq.result) ? keysReq.result : [];
          for (const key of keys) {
            store.delete(key);
          }
        };
        keysReq.onerror = () =>
          reject(keysReq.error ?? new Error('Failed to list offline queue keys.'));
        tx.oncomplete = () => resolve();
        tx.onerror = () =>
          reject(tx.error ?? new Error('Failed to clear offline queue.'));
        tx.onabort = () =>
          reject(tx.error ?? new Error('Clearing offline queue was aborted.'));
      });
    } finally {
      db.close();
    }
  },
};

/** Persist a non-secret public user hint so cold offline launches stay usable. */
export function saveOfflineUserHint(user: PublicUser): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(USER_HINT_KEY, JSON.stringify(user));
  } catch {
    // Ignore restricted storage errors.
  }
}

/** Load the cached non-secret public user hint for offline cold launch fallback. */
export function loadOfflineUserHint(): PublicUser | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = readMigratedStorage(window.localStorage, USER_HINT_KEY, LEGACY_USER_HINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PublicUser>;
    if (
      !parsed ||
      typeof parsed.id !== 'string' ||
      typeof parsed.username !== 'string' ||
      (parsed.role !== 'admin' && parsed.role !== 'member') ||
      typeof parsed.createdAt !== 'string'
    ) {
      return null;
    }
    return {
      id: parsed.id,
      username: parsed.username,
      role: parsed.role,
      createdAt: parsed.createdAt,
    };
  } catch {
    return null;
  }
}

/** Clear the cached public user hint on sign-out. */
export function clearOfflineUserHint(): void {
  try {
    if (typeof window === 'undefined') return;
    removeMigratedStorage(window.localStorage, USER_HINT_KEY, LEGACY_USER_HINT_KEY);
  } catch {
    // Ignore restricted storage errors.
  }
}

function runTx<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  op: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(OFFLINE_STORE_NAME, mode);
    const store = tx.objectStore(OFFLINE_STORE_NAME);
    const request = op(store);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('IndexedDB transaction failed.'));
  });
}
