import { describe, expect, it } from 'vitest';
import {
  readMigratedStorage,
  removeMigratedStorage,
} from '../../src/web/utils/storageMigration.js';

function makeMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

describe('storageMigration', () => {
  it('migrates legacy gigdocket_* values to hivedocket_* and removes the old key', () => {
    const storage = makeMemoryStorage({ gigdocket_irs_enabled: 'true' });
    const value = readMigratedStorage(
      storage,
      'hivedocket_irs_enabled',
      'gigdocket_irs_enabled',
    );
    expect(value).toBe('true');
    expect(storage.map.get('hivedocket_irs_enabled')).toBe('true');
    expect(storage.map.has('gigdocket_irs_enabled')).toBe(false);
  });

  it('prefers current key when both exist', () => {
    const storage = makeMemoryStorage({
      hivedocket_irs_rate_cents: '70',
      gigdocket_irs_rate_cents: '67',
    });
    expect(
      readMigratedStorage(
        storage,
        'hivedocket_irs_rate_cents',
        'gigdocket_irs_rate_cents',
      ),
    ).toBe('70');
  });

  it('removes both current and legacy keys', () => {
    const storage = makeMemoryStorage({
      hivedocket_draft_v1: 'a',
      gigdocket_draft_v1: 'b',
    });
    removeMigratedStorage(storage, 'hivedocket_draft_v1', 'gigdocket_draft_v1');
    expect(storage.map.size).toBe(0);
  });
});
