import type {
  ActiveShift,
  EndShiftPayload,
  StartShiftPayload,
} from '../api/types.js';
import {
  OFFLINE_SHIFT_ID_PREFIX,
  defaultOfflineQueueStorage,
  generateOfflineId,
  isLocalOfflineShiftId,
  type OfflineQueueItem,
  type OfflineStartShiftItem,
} from './offlineQueue.js';
import { collapseOfflineShiftEnd } from './offlineSync.js';

/** Persists a new live shift start mutation in the offline queue. */
export async function queueLiveShiftStart(
  userId: string,
  payload: StartShiftPayload,
): Promise<void> {
  await defaultOfflineQueueStorage.put({
    id: generateOfflineId(OFFLINE_SHIFT_ID_PREFIX),
    userId,
    createdAt: Date.now(),
    kind: 'start_shift',
    payload,
    lastError: null,
  });
}

/** Updates a local offline start shift's odometer, or queues an update_active_shift item. */
export async function queueLiveStartOdometerUpdate(
  userId: string,
  activeShift: ActiveShift,
  offlineQueue: readonly OfflineQueueItem[],
  startOdometer: number,
): Promise<'local' | 'queued'> {
  if (isLocalOfflineShiftId(activeShift.id)) {
    const localStart = findLocalStartItem(activeShift.id, offlineQueue);
    if (localStart) {
      await defaultOfflineQueueStorage.put({
        ...localStart,
        payload: { ...localStart.payload, startOdometer },
        lastError: null,
      });
      return 'local';
    }
  }
  await defaultOfflineQueueStorage.put({
    id: generateOfflineId('offline-start-odo-'),
    userId,
    createdAt: Date.now(),
    kind: 'update_active_shift',
    activeShiftId: activeShift.id,
    payload: { startOdometer },
    lastError: null,
  });
  return 'queued';
}

/** Updates a local offline start shift's stops count, or queues an atomic stopsDelta mutation. */
export async function queueLiveStopDelta(
  userId: string,
  activeShift: ActiveShift,
  offlineQueue: readonly OfflineQueueItem[],
  delta: 1 | -1,
): Promise<'local' | 'queued'> {
  if (isLocalOfflineShiftId(activeShift.id)) {
    const localStart = findLocalStartItem(activeShift.id, offlineQueue);
    if (localStart) {
      const next = Math.max(0, Math.min(10_000, (activeShift.stopsCount ?? 0) + delta));
      await defaultOfflineQueueStorage.put({
        ...localStart,
        payload: { ...localStart.payload, stopsCount: next },
        lastError: null,
      });
      return 'local';
    }
  }
  await defaultOfflineQueueStorage.put({
    id: generateOfflineId('offline-stop-'),
    userId,
    createdAt: Date.now(),
    kind: 'update_active_shift',
    activeShiftId: activeShift.id,
    payload: { stopsDelta: delta },
    lastError: null,
  });
  return 'queued';
}

/** Collapses a local offline start+end into create_shift, or queues an end_shift mutation. */
export async function queueLiveShiftEnd(
  userId: string,
  activeShift: ActiveShift,
  offlineQueue: readonly OfflineQueueItem[],
  payload: EndShiftPayload,
): Promise<'collapsed' | 'queued'> {
  if (isLocalOfflineShiftId(activeShift.id)) {
    const localStart = findLocalStartItem(activeShift.id, offlineQueue);
    if (localStart) {
      await collapseOfflineShiftEnd(defaultOfflineQueueStorage, userId, localStart, payload);
      return 'collapsed';
    }
  }
  await defaultOfflineQueueStorage.put({
    id: generateOfflineId('offline-end-'),
    userId,
    createdAt: Date.now(),
    kind: 'end_shift',
    activeShiftId: activeShift.id,
    payload,
    lastError: null,
  });
  return 'queued';
}

/** Discards a local offline start shift and any orphaned updates, or queues a cancel_shift mutation. */
export async function queueLiveShiftCancel(
  userId: string,
  activeShiftId: string,
): Promise<'local' | 'queued'> {
  if (isLocalOfflineShiftId(activeShiftId)) {
    const items = await defaultOfflineQueueStorage.list(userId);
    await defaultOfflineQueueStorage.remove(activeShiftId);
    for (const item of items) {
      if (
        item.kind === 'update_active_shift' &&
        item.activeShiftId === activeShiftId
      ) {
        await defaultOfflineQueueStorage.remove(item.id);
      }
    }
    return 'local';
  }
  await defaultOfflineQueueStorage.put({
    id: generateOfflineId('offline-cancel-'),
    userId,
    createdAt: Date.now(),
    kind: 'cancel_shift',
    activeShiftId,
    lastError: null,
  });
  return 'queued';
}

function findLocalStartItem(
  activeShiftId: string,
  offlineQueue: readonly OfflineQueueItem[],
): OfflineStartShiftItem | undefined {
  return offlineQueue.find(
    (item): item is OfflineStartShiftItem =>
      item.id === activeShiftId && item.kind === 'start_shift',
  );
}
