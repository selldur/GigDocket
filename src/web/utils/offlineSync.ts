import { ApiError, api } from '../api/client.js';
import type { EndShiftPayload, NewShiftPayload } from '../api/types.js';
import { EXPENSE_CATEGORY_LABELS, formatCents, localDateFromIsoTimestamp, todayIsoDate } from './format.js';
import {
  defaultOfflineQueueStorage,
  generateOfflineId,
  type OfflineQueueItem,
  type OfflineQueueStorage,
  type OfflineStartShiftItem,
} from './offlineQueue.js';

/** Summary returned after flushing a user's offline mutation queue. */
export interface OfflineSyncResult {
  readonly syncedCount: number;
  readonly failedCount: number;
  readonly remainingCount: number;
  readonly pausedReason: 'auth_expired' | 'error' | null;
}

/** Optional controls for `syncUserQueue`. */
export interface SyncUserQueueOptions {
  readonly onlyItemId?: string;
  readonly storage?: OfflineQueueStorage;
}

const activeSyncByUser = new Map<string, Promise<OfflineSyncResult>>();

/**
 * Flush queued offline mutations for `userId` in strict FIFO order.
 * Concurrent calls for the same user coalesce into a single in-flight promise.
 */
export function syncUserQueue(
  userId: string,
  options: SyncUserQueueOptions = {},
): Promise<OfflineSyncResult> {
  const existing = activeSyncByUser.get(userId);
  if (existing) return existing;

  const task = runFifoSync(userId, options).finally(() => {
    activeSyncByUser.delete(userId);
  });
  activeSyncByUser.set(userId, task);
  return task;
}

/**
 * Collapse an offline `start_shift` queue item and its ending payload into one
 * atomic `create_shift` queue item, removing the old `start_shift` entry.
 */
export async function collapseOfflineShiftEnd(
  storage: OfflineQueueStorage,
  userId: string,
  startItem: OfflineStartShiftItem,
  endPayload: EndShiftPayload,
): Promise<void> {
  const queuedItems = await storage.list(userId);
  const foldedUpdateIds: string[] = [];
  let foldedStartOdo = startItem.payload.startOdometer ?? null;
  let foldedStops: number | null = startItem.payload.stopsCount ?? null;

  for (const item of queuedItems) {
    if (
      item.userId === userId &&
      item.kind === 'update_active_shift' &&
      item.activeShiftId === startItem.id
    ) {
      foldedUpdateIds.push(item.id);
      if (item.payload.startOdometer !== undefined) {
        foldedStartOdo = item.payload.startOdometer;
      }
      if (item.payload.stopsCount !== undefined) {
        foldedStops = item.payload.stopsCount;
      } else if (item.payload.stopsDelta !== undefined) {
        foldedStops = Math.max(
          0,
          Math.min(10_000, (foldedStops ?? 0) + item.payload.stopsDelta),
        );
      }
    }
  }

  const startOdometer = foldedStartOdo ?? endPayload.startOdometer ?? null;
  if (startOdometer === null) {
    throw new Error('Start odometer is required before ending shift.');
  }
  const stopsCount =
    endPayload.stopsCount !== undefined ? endPayload.stopsCount : foldedStops;
  const vehicleId =
    endPayload.vehicleId !== undefined
      ? endPayload.vehicleId
      : startItem.payload.vehicleId;
  const shiftDate =
    endPayload.shiftDate ??
    (startItem.payload.startedAt
      ? localDateFromIsoTimestamp(startItem.payload.startedAt)
      : null) ??
    todayIsoDate();
  const combinedNotes = [startItem.payload.notes?.trim(), endPayload.notes?.trim()]
    .filter((note): note is string => Boolean(note))
    .join('\n');

  const payload: NewShiftPayload = {
    shiftDate,
    platform: endPayload.platform,
    startOdometer,
    endOdometer: endPayload.endOdometer,
    grossCents: endPayload.grossCents,
    tipsCents: endPayload.tipsCents ?? 0,
    ...(stopsCount !== null ? { stopsCount } : {}),
    ...(vehicleId !== undefined ? { vehicleId } : {}),
    ...(endPayload.splits && endPayload.splits.length >= 2
      ? { splits: endPayload.splits }
      : {}),
    ...(combinedNotes ? { notes: combinedNotes } : {}),
    ...(startItem.payload.startedAt ? { startedAt: startItem.payload.startedAt } : {}),
    ...(endPayload.endedAt ? { endedAt: endPayload.endedAt } : {}),
  };

  await storage.put({
    id: generateOfflineId('offline-shift-'),
    userId,
    createdAt: startItem.createdAt,
    kind: 'create_shift',
    payload,
    lastError: null,
  });
  await storage.remove(startItem.id);
  for (const updateId of foldedUpdateIds) {
    await storage.remove(updateId);
  }
}

/** Produce a compact human-readable title and subtitle for the sync drawer UI. */
export function describeOfflineQueueItem(item: OfflineQueueItem): {
  readonly title: string;
  readonly subtitle: string;
} {
  switch (item.kind) {
    case 'create_shift': {
      const total = item.payload.grossCents + (item.payload.tipsCents ?? 0);
      return {
        title: `Shift · ${item.payload.platform}`,
        subtitle: `${item.payload.shiftDate} · ${formatCents(total)}`,
      };
    }
    case 'create_expense': {
      const label = EXPENSE_CATEGORY_LABELS[item.payload.category];
      const suffix = item.receiptBlob ? ' + receipt' : '';
      return {
        title: `Expense · ${label}${suffix}`,
        subtitle: `${item.payload.expenseDate} · ${formatCents(item.payload.amountCents)}`,
      };
    }
    case 'start_shift':
      return {
        title: 'Live Shift Start',
        subtitle:
          item.payload.startOdometer !== undefined &&
          item.payload.startOdometer !== null
            ? `Start odo ${item.payload.startOdometer}`
            : 'Start odo pending',
      };
    case 'update_active_shift': {
      const parts: string[] = [];
      if (item.payload.startOdometer !== undefined) {
        parts.push(`Start odo ${item.payload.startOdometer}`);
      }
      if (item.payload.stopsDelta !== undefined) {
        const d = item.payload.stopsDelta;
        parts.push(d > 0 ? `+${d} Stop` : `${d} Stop`);
      } else if (item.payload.stopsCount !== undefined) {
        parts.push(`Stops: ${item.payload.stopsCount ?? 'cleared'}`);
      }
      return {
        title:
          item.payload.startOdometer !== undefined &&
          item.payload.stopsDelta === undefined &&
          item.payload.stopsCount === undefined
            ? 'Set Start Odometer'
            : 'Update Live Shift',
        subtitle: parts.join(' · ') || 'Live shift update',
      };
    }
    case 'cancel_shift':
      return {
        title: 'Live Shift Discard',
        subtitle: 'Cancel active shift',
      };
    case 'end_shift':
      return {
        title: `Live Shift End · ${item.payload.platform}`,
        subtitle: `End odo ${item.payload.endOdometer} · ${formatCents(item.payload.grossCents)}`,
      };
  }
}

async function runFifoSync(
  userId: string,
  options: SyncUserQueueOptions,
): Promise<OfflineSyncResult> {
  const storage = options.storage ?? defaultOfflineQueueStorage;
  const allItems = await storage.list(userId);
  const targets = options.onlyItemId
    ? allItems.filter((item) => item.id === options.onlyItemId)
    : allItems;

  if (targets.length === 0) {
    return {
      syncedCount: 0,
      failedCount: 0,
      remainingCount: allItems.length,
      pausedReason: null,
    };
  }

  let syncedCount = 0;
  let failedCount = 0;
  let pausedReason: 'auth_expired' | 'error' | null = null;
  const failedStartShiftIds = new Set<string>();

  for (const item of targets) {
    if (
      (item.kind === 'end_shift' ||
        item.kind === 'cancel_shift' ||
        item.kind === 'update_active_shift') &&
      failedStartShiftIds.has(item.activeShiftId)
    ) {
      continue;
    }

    let latestItem: OfflineQueueItem = item;
    try {
      await dispatchQueueItem(storage, item, (updated) => {
        latestItem = updated;
      });
      await storage.remove(item.id);
      syncedCount += 1;
    } catch (err) {
      failedCount += 1;
      const message = formatSyncError(err);
      if (err instanceof ApiError && err.status === 401) {
        pausedReason = 'auth_expired';
        break;
      }
      await storage.put({ ...latestItem, lastError: message });
      pausedReason = 'error';
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        if (item.kind === 'start_shift') {
          failedStartShiftIds.add(item.id);
        }
        continue;
      }
      break;
    }
  }

  const remaining = await storage.list(userId);
  return {
    syncedCount,
    failedCount,
    remainingCount: remaining.length,
    pausedReason,
  };
}

async function dispatchQueueItem(
  storage: OfflineQueueStorage,
  item: OfflineQueueItem,
  onItemUpdated: (updated: OfflineQueueItem) => void,
): Promise<void> {
  switch (item.kind) {
    case 'create_shift':
      await api.createShift(item.payload);
      return;
    case 'start_shift':
      await api.startShift(item.payload);
      return;
    case 'update_active_shift':
      await api.updateActiveShift(item.payload);
      return;
    case 'cancel_shift':
      try {
        await api.cancelActiveShift();
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          return;
        }
        throw err;
      }
      return;
    case 'end_shift':
      await api.endShift(item.payload);
      return;
    case 'create_expense': {
      let expenseId = item.syncedExpenseId;
      if (!expenseId) {
        const res = await api.createExpense(item.payload);
        expenseId = res.expense.id;
      }
      if (item.receiptBlob) {
        try {
          await api.uploadExpenseReceipt(expenseId, item.receiptBlob);
        } catch (receiptErr) {
          // Persist created expense ID so retrying only uploads the receipt without duplicating.
          const updated: OfflineQueueItem = { ...item, syncedExpenseId: expenseId };
          await storage.put(updated);
          onItemUpdated(updated);
          throw receiptErr;
        }
      }
      return;
    }
  }
}

function formatSyncError(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return 'Unable to sync queued entry.';
}
