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
});
