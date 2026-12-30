import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_GIG_PLATFORMS,
  PlatformConflictError,
  createPlatform,
  createShift,
  deletePlatform,
  listPlatforms,
  openDatabase,
  reorderPlatforms,
  updatePlatform,
} from '../../src/core/index.js';

function createTestUser(db: ReturnType<typeof openDatabase>['db'], id: string, username: string) {
  db.prepare(
    'INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(id, username, 'hash', 'member', new Date().toISOString());
}

describe('gig platforms repository', () => {
  let tmpDir: string;
  let dbPath: string;
  let db: ReturnType<typeof openDatabase>['db'];

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-platforms-'));
    dbPath = path.join(tmpDir, 'test.db');
    db = openDatabase(dbPath).db;
    createTestUser(db, 'user-1', 'driver1');
    createTestUser(db, 'user-2', 'driver2');
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('lazily seeds the 6 default platforms on first list', () => {
    const seeded = listPlatforms(db, 'user-1');
    expect(seeded.map((p) => p.name)).toEqual([...DEFAULT_GIG_PLATFORMS]);
    expect(seeded.map((p) => p.sortOrder)).toEqual([0, 1, 2, 3, 4, 5]);
    // Calling again is idempotent
    const second = listPlatforms(db, 'user-1');
    expect(second.map((p) => p.id)).toEqual(seeded.map((p) => p.id));
  });

  it('creates custom platforms and rejects case-insensitive duplicates', () => {
    const created = createPlatform(db, 'user-1', { name: 'Shipt' });
    expect(created.name).toBe('Shipt');
    expect(created.sortOrder).toBe(DEFAULT_GIG_PLATFORMS.length);

    expect(() => createPlatform(db, 'user-1', { name: 'shipt' })).toThrow(
      PlatformConflictError,
    );
    expect(() => createPlatform(db, 'user-1', { name: 'UBER' })).toThrow(
      PlatformConflictError,
    );

    // Other users are isolated
    const other = createPlatform(db, 'user-2', { name: 'Shipt' });
    expect(other.userId).toBe('user-2');
  });

  it('reorders platforms atomically and preserves unmentioned owned IDs', () => {
    const initial = listPlatforms(db, 'user-1');
    const lyft = initial.find((p) => p.name === 'Lyft');
    const spark = initial.find((p) => p.name === 'Spark');
    expect(lyft && spark).toBeTruthy();

    const reordered = reorderPlatforms(db, 'user-1', {
      orderedIds: [lyft!.id, spark!.id],
    });
    expect(reordered[0]?.name).toBe('Lyft');
    expect(reordered[1]?.name).toBe('Spark');
    expect(reordered.length).toBe(DEFAULT_GIG_PLATFORMS.length);
  });

  it('renames and archives platforms without altering historical shifts', () => {
    const shift = createShift(db, 'user-1', {
      shiftDate: '2026-12-01',
      platform: 'Uber',
      startOdometer: 1000,
      endOdometer: 1050,
      grossCents: 8500,
      tipsCents: 1500,
    });

    const platforms = listPlatforms(db, 'user-1');
    const uber = platforms.find((p) => p.name === 'Uber')!;
    const renamed = updatePlatform(db, 'user-1', uber.id, {
      name: 'Uber Eats',
      archived: true,
    });
    expect(renamed?.name).toBe('Uber Eats');
    expect(renamed?.archivedAt).not.toBeNull();

    // Hidden from active list, still visible when includeArchived is true
    expect(listPlatforms(db, 'user-1').some((p) => p.id === uber.id)).toBe(false);
    expect(
      listPlatforms(db, 'user-1', { includeArchived: true }).some((p) => p.id === uber.id),
    ).toBe(true);

    // Historical shift record keeps its exact original label
    const row = db
      .prepare('SELECT platform FROM shifts WHERE id = ?')
      .get(shift.id) as { platform: string };
    expect(row.platform).toBe('Uber');

    // Cross-user isolation
    expect(updatePlatform(db, 'user-2', uber.id, { name: 'Hijacked' })).toBeNull();
    expect(deletePlatform(db, 'user-2', uber.id)).toBe(false);

    // Restore works
    const restored = updatePlatform(db, 'user-1', uber.id, { archived: false });
    expect(restored?.archivedAt).toBeNull();
    expect(deletePlatform(db, 'user-1', uber.id)).toBe(true);
  });
});
