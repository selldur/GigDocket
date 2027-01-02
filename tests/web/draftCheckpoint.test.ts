import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearDraft,
  clearUserDrafts,
  formatDraftAge,
  loadDraft,
  saveDraft,
} from '../../src/web/utils/draftCheckpoint.js';

function createMockStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

beforeEach(() => {
  const mock = createMockStorage();
  vi.stubGlobal('window', { localStorage: mock });
  vi.stubGlobal('localStorage', mock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('draftCheckpoint', () => {
  it('saves, loads, isolates per user, and clears scoped drafts', () => {
    saveDraft('user-1', 'expense', { amount: '42.50' });
    saveDraft('user-1', 'shift_missed', { platform: 'Uber' });
    saveDraft('user-2', 'expense', { amount: '15.00' });

    expect(loadDraft<{ amount: string }>('user-1', 'expense')?.data).toEqual({
      amount: '42.50',
    });
    expect(loadDraft<{ amount: string }>('user-2', 'expense')?.data).toEqual({
      amount: '15.00',
    });

    clearDraft('user-1', 'expense');
    expect(loadDraft('user-1', 'expense')).toBeNull();
    expect(loadDraft('user-1', 'shift_missed')).not.toBeNull();

    clearUserDrafts('user-1');
    expect(loadDraft('user-1', 'shift_missed')).toBeNull();
    expect(loadDraft('user-2', 'expense')).not.toBeNull();
  });

  it('purges corrupt JSON envelopes safely', () => {
    const key = 'hivedocket_draft_v1:user-1:bad';
    globalThis.localStorage.setItem(key, '{not-json');
    expect(loadDraft('user-1', 'bad')).toBeNull();
    expect(globalThis.localStorage.getItem(key)).toBeNull();
  });

  it('formats draft ages concisely', () => {
    const now = 1_000_000_000;
    expect(formatDraftAge(now - 5_000, now)).toBe('just now');
    expect(formatDraftAge(now - 3 * 60_000, now)).toBe('3m ago');
    expect(formatDraftAge(now - 2 * 3_600_000, now)).toBe('2h ago');
    expect(formatDraftAge(now - 4 * 86_400_000, now)).toBe('4d ago');
  });
});
