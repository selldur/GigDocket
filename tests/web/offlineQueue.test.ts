import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '../../src/web/api/client.js';
import { shouldAutoSync } from '../../src/web/hooks/useOfflineSync.js';
import {
  deriveEffectiveActiveShift,
  OFFLINE_SHIFT_ID_PREFIX,
  type OfflineQueueItem,
  type OfflineQueueStorage,
  type OfflineStartShiftItem,
} from '../../src/web/utils/offlineQueue.js';
import {
  collapseOfflineShiftEnd,
  describeOfflineQueueItem,
  syncUserQueue,
} from '../../src/web/utils/offlineSync.js';

function createMemoryStorage(): OfflineQueueStorage {
  const items = new Map<string, OfflineQueueItem>();
  return {
    async put(item) {
      items.set(item.id, item);
    },
    async list(userId) {
      return [...items.values()]
        .filter((i) => i.userId === userId)
        .sort((a, b) => a.createdAt - b.createdAt);
    },
    async remove(id) {
      items.delete(id);
    },
    async clearUser(userId) {
      for (const [id, item] of items.entries()) {
        if (item.userId === userId) {
          items.delete(id);
        }
      }
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Offline queue & FIFO sync', () => {
  it('overlays local start_shift and collapses offline start+end into create_shift', async () => {
    const storage = createMemoryStorage();
    const startItem: OfflineStartShiftItem = {
      id: `${OFFLINE_SHIFT_ID_PREFIX}1`,
      userId: 'u1',
      createdAt: 100,
      kind: 'start_shift',
      payload: {
        startOdometer: 1000,
        startedAt: '2026-12-28T10:00:00.000Z',
        notes: 'Morning',
      },
      lastError: null,
    };
    await storage.put(startItem);

    const effective = deriveEffectiveActiveShift(
      null,
      await storage.list('u1'),
      'u1',
    );
    expect(effective?.id).toBe(startItem.id);

    await collapseOfflineShiftEnd(storage, 'u1', startItem, {
      endOdometer: 1040,
      platform: 'Uber',
      grossCents: 8000,
      tipsCents: 500,
      endedAt: '2026-12-28T12:00:00.000Z',
    });

    const items = await storage.list('u1');
    expect(items).toHaveLength(1);
    expect(items[0]?.kind).toBe('create_shift');
  });

  it('replays expense + receipt idempotently and pauses cleanly on 401 or error', async () => {
    const storage = createMemoryStorage();
    await storage.put({
      id: 'exp-q1',
      userId: 'u1',
      createdAt: 1,
      kind: 'create_expense',
      payload: {
        expenseDate: '2026-12-28',
        category: 'fuel',
        amountCents: 3500,
        odometer: 150,
        fuelGallons: 9,
      },
      receiptBlob: new Blob([new Uint8Array([0xff, 0xd8, 0xff])], {
        type: 'image/jpeg',
      }),
      lastError: null,
    });

    const createExpSpy = vi.spyOn(api, 'createExpense').mockResolvedValue({
      expense: {
        id: 'srv-exp-1',
        userId: 'u1',
        expenseDate: '2026-12-28',
        category: 'fuel',
        amountCents: 3500,
        store: 'Shell',
        location: '',
        odometer: 150,
        fuelGallons: 9,
        isFullTank: true,
        notes: '',
        receipt: null,
        createdAt: '2026-12-28T12:00:00.000Z',
        updatedAt: '2026-12-28T12:00:00.000Z',
      },
    });
    const uploadSpy = vi
      .spyOn(api, 'uploadExpenseReceipt')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({
        receipt: {
          id: 'rec-1',
          mimeType: 'image/jpeg',
          sizeBytes: 3,
          createdAt: '2026-12-28T12:00:00.000Z',
        },
      });

    const first = await syncUserQueue('u1', { storage });
    expect(first.pausedReason).toBe('error');
    expect(first.remainingCount).toBe(1);
    const savedAfterFirst = (await storage.list('u1'))[0];
    expect(
      savedAfterFirst?.kind === 'create_expense' && savedAfterFirst.syncedExpenseId,
    ).toBe('srv-exp-1');

    // Second pass: retries ONLY receipt upload (no duplicate expense create)
    createExpSpy.mockClear();
    const second = await syncUserQueue('u1', { storage });
    expect(second.syncedCount).toBe(1);
    expect(second.remainingCount).toBe(0);
    expect(createExpSpy).not.toHaveBeenCalled();
    expect(uploadSpy).toHaveBeenCalledTimes(2);

    // 401 pauses with auth_expired
    await storage.put({
      id: 'shift-q2',
      userId: 'u1',
      createdAt: 2,
      kind: 'create_shift',
      payload: {
        shiftDate: '2026-12-28',
        platform: 'Lyft',
        startOdometer: 100,
        endOdometer: 120,
        grossCents: 4000,
      },
      lastError: null,
    });
    vi.spyOn(api, 'createShift').mockRejectedValueOnce(
      new ApiError(401, 'UNAUTHORIZED', 'Expired'),
    );
    const unauth = await syncUserQueue('u1', { storage });
    expect(unauth.pausedReason).toBe('auth_expired');
    expect(unauth.remainingCount).toBe(1);
  });

  it('clears only the signed-out user queue and pauses auto-sync after errors', async () => {
    const storage = createMemoryStorage();
    await storage.put({
      id: 'u1-item',
      userId: 'u1',
      createdAt: 1,
      kind: 'create_shift',
      payload: {
        shiftDate: '2026-12-28',
        platform: 'Uber',
        startOdometer: 100,
        endOdometer: 110,
        grossCents: 2500,
      },
      lastError: null,
    });
    await storage.put({
      id: 'u2-item',
      userId: 'u2',
      createdAt: 2,
      kind: 'create_shift',
      payload: {
        shiftDate: '2026-12-28',
        platform: 'Lyft',
        startOdometer: 200,
        endOdometer: 215,
        grossCents: 3000,
      },
      lastError: null,
    });

    await storage.clearUser('u1');
    expect(await storage.list('u1')).toHaveLength(0);
    expect(await storage.list('u2')).toHaveLength(1);

    expect(
      shouldAutoSync({
        hasUser: true,
        isOnline: true,
        queueLength: 1,
        syncAuthExpired: false,
        syncErrorPaused: true,
        syncing: false,
      }),
    ).toBe(false);
    expect(
      shouldAutoSync({
        hasUser: true,
        isOnline: true,
        queueLength: 1,
        syncAuthExpired: false,
        syncErrorPaused: false,
        syncing: false,
      }),
    ).toBe(true);
  });

  it('skips non-401 4xx conflicts without blocking later items, overlays cancel/update, and collapses deferred startOdometer', async () => {
    const storage = createMemoryStorage();
    await storage.put({
      id: 'q-conflict',
      userId: 'u1',
      createdAt: 1,
      kind: 'create_shift',
      payload: {
        shiftDate: '2026-12-29',
        platform: 'Uber',
        startOdometer: 100,
        endOdometer: 110,
        grossCents: 2000,
      },
      lastError: null,
    });
    await storage.put({
      id: 'q-cancel',
      userId: 'u1',
      createdAt: 2,
      kind: 'cancel_shift',
      activeShiftId: 'srv-active-9',
      lastError: null,
    });
    await storage.put({
      id: 'q-later',
      userId: 'u1',
      createdAt: 3,
      kind: 'create_shift',
      payload: {
        shiftDate: '2026-12-29',
        platform: 'Lyft',
        startOdometer: 120,
        endOdometer: 135,
        grossCents: 3500,
      },
      lastError: null,
    });

    // Derive overlays update_active_shift and cancel_shift
    const updatedView = deriveEffectiveActiveShift(
      {
        id: 'srv-1',
        userId: 'u1',
        startOdometer: null,
        stopsCount: null,
        startedAt: '2026-12-29T10:00:00.000Z',
        notes: '',
        createdAt: '2026-12-29T10:00:00.000Z',
        updatedAt: '2026-12-29T10:00:00.000Z',
      },
      [
        {
          id: 'q-upd',
          userId: 'u1',
          createdAt: 1,
          kind: 'update_active_shift',
          activeShiftId: 'srv-1',
          payload: { startOdometer: 5000 },
          lastError: null,
        },
        {
          id: 'q-s1',
          userId: 'u1',
          createdAt: 2,
          kind: 'update_active_shift',
          activeShiftId: 'srv-1',
          payload: { stopsDelta: 1 },
          lastError: null,
        },
        {
          id: 'q-s2',
          userId: 'u1',
          createdAt: 3,
          kind: 'update_active_shift',
          activeShiftId: 'srv-1',
          payload: { stopsDelta: 1 },
          lastError: null,
        },
        {
          id: 'q-s3',
          userId: 'u1',
          createdAt: 4,
          kind: 'update_active_shift',
          activeShiftId: 'srv-1',
          payload: { stopsDelta: -1 },
          lastError: null,
        },
      ],
      'u1',
    );
    expect(updatedView?.startOdometer).toBe(5000);
    expect(updatedView?.stopsCount).toBe(1);
    expect(
      deriveEffectiveActiveShift(
        {
          id: 'srv-active-9',
          userId: 'u1',
          startOdometer: 5000,
          stopsCount: null,
          startedAt: '2026-12-29T10:00:00.000Z',
          notes: '',
          createdAt: '2026-12-29T10:00:00.000Z',
          updatedAt: '2026-12-29T10:00:00.000Z',
        },
        await storage.list('u1'),
        'u1',
      ),
    ).toBeNull();

    vi.spyOn(api, 'createShift')
      .mockRejectedValueOnce(new ApiError(409, 'CONFLICT', 'Duplicate shift'))
      .mockResolvedValueOnce({
        shift: {
          id: 'srv-lyft',
          userId: 'u1',
          shiftDate: '2026-12-29',
          platform: 'Lyft',
          startOdometer: 120,
          endOdometer: 135,
          grossCents: 3500,
          tipsCents: 0,
          stopsCount: null,
          notes: '',
          startedAt: null,
          endedAt: null,
          durationMinutes: null,
          createdAt: '2026-12-29T12:00:00.000Z',
          updatedAt: '2026-12-29T12:00:00.000Z',
        },
      });
    // 404 on cancelActiveShift is treated as idempotent success
    vi.spyOn(api, 'cancelActiveShift').mockRejectedValueOnce(
      new ApiError(404, 'NOT_FOUND', 'Already cancelled'),
    );

    const result = await syncUserQueue('u1', { storage });
    expect(result.failedCount).toBe(1);
    expect(result.syncedCount).toBe(2);
    expect(result.pausedReason).toBe('error');
    const remaining = await storage.list('u1');
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.id).toBe('q-conflict');
    expect(remaining[0]?.lastError).toBe('Duplicate shift');

    // Collapse offline start without odometer using fallback startOdometer & folded stopsDelta
    const startNoOdo: OfflineStartShiftItem = {
      id: `${OFFLINE_SHIFT_ID_PREFIX}no-odo`,
      userId: 'u1',
      createdAt: 10,
      kind: 'start_shift',
      payload: { startedAt: '2026-12-29T10:00:00.000Z' },
      lastError: null,
    };
    await storage.put(startNoOdo);
    await storage.put({
      id: 'q-fold-stop-1',
      userId: 'u1',
      createdAt: 11,
      kind: 'update_active_shift',
      activeShiftId: startNoOdo.id,
      payload: { stopsDelta: 1 },
      lastError: null,
    });
    await storage.put({
      id: 'q-fold-stop-2',
      userId: 'u1',
      createdAt: 12,
      kind: 'update_active_shift',
      activeShiftId: startNoOdo.id,
      payload: { stopsDelta: 1 },
      lastError: null,
    });
    await collapseOfflineShiftEnd(storage, 'u1', startNoOdo, {
      startOdometer: 2000,
      endOdometer: 2030,
      platform: 'Uber',
      grossCents: 4500,
      endedAt: '2026-12-29T12:00:00.000Z',
    });
    const afterCollapse = await storage.list('u1');
    const collapsed = afterCollapse.find((i) => i.kind === 'create_shift' && i.id !== 'q-conflict');
    expect(collapsed?.kind === 'create_shift' ? collapsed.payload.startOdometer : null).toBe(2000);
    expect(collapsed?.kind === 'create_shift' ? collapsed.payload.stopsCount : null).toBe(2);
    expect(afterCollapse.some((i) => i.id.startsWith('q-fold-stop-'))).toBe(false);

    // Verify describeOfflineQueueItem labels for active shift updates
    expect(
      describeOfflineQueueItem({
        id: 'd1',
        userId: 'u1',
        createdAt: 1,
        kind: 'update_active_shift',
        activeShiftId: 'srv-1',
        payload: { stopsDelta: 1 },
        lastError: null,
      }),
    ).toEqual({ title: 'Update Live Shift', subtitle: '+1 Stop' });
    expect(
      describeOfflineQueueItem({
        id: 'd2',
        userId: 'u1',
        createdAt: 1,
        kind: 'update_active_shift',
        activeShiftId: 'srv-1',
        payload: { stopsDelta: -1 },
        lastError: null,
      }),
    ).toEqual({ title: 'Update Live Shift', subtitle: '-1 Stop' });
    expect(
      describeOfflineQueueItem({
        id: 'd3',
        userId: 'u1',
        createdAt: 1,
        kind: 'update_active_shift',
        activeShiftId: 'srv-1',
        payload: { startOdometer: 1234 },
        lastError: null,
      }),
    ).toEqual({ title: 'Set Start Odometer', subtitle: 'Start odo 1234' });
  });
});
