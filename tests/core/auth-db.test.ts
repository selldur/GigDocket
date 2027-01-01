import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AuthError,
  closeDatabase,
  createAuthService,
  createExpense,
  createShift,
  deleteExpense,
  deleteShift,
  getUserPreferences,
  listAvailableTaxYears,
  listExpenses,
  listExpensesPage,
  listExpensesWithReceiptStorage,
  listFuelAnchorChainBefore,
  listShifts,
  listShiftsPage,
  openDatabase,
  updateExpense,
  updateShift,
  updateUserPreferences,
  upsertExpenseReceipt,
} from '../../src/core/index.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-auth-db-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('SQLite migrations & corrupt DB recovery', () => {
  it('migrates fresh database to v6 with all tables and indexes', () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'gigdocket.db');
    const result = openDatabase(dbPath);
    try {
      expect(result.recoveredFromCorrupt).toBe(false);
      expect(result.corruptBackupPath).toBeNull();

      const versionRow = result.db
        .prepare('SELECT MAX(version) AS v FROM schema_migrations')
        .get() as { v: number } | undefined;
      expect(versionRow?.v).toBe(12);

      const tables = result.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all()
        .map((r) => (r as { name: string }).name);

      expect(tables).toEqual(
        expect.arrayContaining([
          'users',
          'invites',
          'sessions',
          'shifts',
          'shift_splits',
          'active_shifts',
          'expenses',
          'receipts',
          'user_preferences',
          'schema_migrations',
        ]),
      );

      const indexes = result.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'")
        .all()
        .map((r) => (r as { name: string }).name);

      expect(indexes).toEqual(
        expect.arrayContaining([
          'idx_shifts_user_date',
          'idx_shift_splits_shift',
          'idx_shift_splits_user_platform',
          'idx_expenses_user_date',
          'idx_sessions_user',
          'idx_sessions_expires',
          'idx_receipts_user',
        ]),
      );
    } finally {
      closeDatabase(result.db);
    }
  });

  it('quarantines corrupt database files and sidecars atomically before re-initializing', () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'corrupt.db');
    fs.writeFileSync(dbPath, 'not a valid sqlite database file at all');
    fs.writeFileSync(`${dbPath}-wal`, 'stale wal bytes');
    fs.writeFileSync(`${dbPath}-shm`, 'stale shm bytes');

    const result = openDatabase(dbPath);
    try {
      expect(result.recoveredFromCorrupt).toBe(true);
      expect(result.corruptBackupPath).not.toBeNull();
      const backup = result.corruptBackupPath ?? '';
      expect(fs.existsSync(backup)).toBe(true);
      expect(fs.readFileSync(backup, 'utf8')).toBe('not a valid sqlite database file at all');
      expect(fs.existsSync(`${dbPath}`)).toBe(true);

      const versionRow = result.db
        .prepare('SELECT MAX(version) AS v FROM schema_migrations')
        .get() as { v: number } | undefined;
      expect(versionRow?.v).toBe(12);
    } finally {
      closeDatabase(result.db);
    }
  });
});

describe('Auth service & session verification', () => {
  it('bootstraps admin once, enforces single-use invites, and verifies sessions', async () => {
    let currentTime = new Date('2026-12-28T12:00:00.000Z');
    const { db } = openDatabase(':memory:');
    try {
      const auth = createAuthService(db, {
        bootstrapToken: 'bootstrap-token-xyz-123',
        now: () => currentTime,
      });

      expect(auth.countUsers()).toBe(0);

      await expect(
        auth.bootstrapAdmin({
          username: 'admin1',
          password: 'correct-horse-battery-staple',
          bootstrapToken: 'wrong-token',
        }),
      ).rejects.toBeInstanceOf(AuthError);

      const admin = await auth.bootstrapAdmin({
        username: 'admin1',
        password: 'correct-horse-battery-staple',
        bootstrapToken: 'bootstrap-token-xyz-123',
      });
      expect(admin.role).toBe('admin');
      expect(auth.countUsers()).toBe(1);

      await expect(
        auth.bootstrapAdmin({
          username: 'admin2',
          password: 'correct-horse-battery-staple',
          bootstrapToken: 'bootstrap-token-xyz-123',
        }),
      ).rejects.toMatchObject({ code: 'BOOTSTRAP_ALREADY_COMPLETE' });

      const invite = auth.createInvite(admin.id);
      const member = await auth.registerWithInvite({
        username: 'driver2',
        password: 'another-strong-password-99',
        inviteToken: invite.token,
      });
      expect(member.role).toBe('member');

      // Reusing invite must fail
      await expect(
        auth.registerWithInvite({
          username: 'driver3',
          password: 'another-strong-password-99',
          inviteToken: invite.token,
        }),
      ).rejects.toMatchObject({ code: 'INVALID_INVITE' });

      // Non-admin cannot create invites
      expect(() => auth.createInvite(member.id)).toThrow(AuthError);

      // Login & verifySession readOnly vs write throttle
      const login = await auth.login({
        username: 'driver2',
        password: 'another-strong-password-99',
      });
      const firstSeen = login.user.createdAt;

      currentTime = new Date('2026-12-28T12:05:00.000Z');
      const readOnlyCheck = auth.verifySession(login.sessionToken, {
        readOnly: true,
      });
      expect(readOnlyCheck?.session.lastSeenAt).toBe(firstSeen);

      const writeCheck = auth.verifySession(login.sessionToken);
      expect(writeCheck?.session.lastSeenAt).toBe('2026-12-28T12:05:00.000Z');

      // Unknown username login returns INVALID_CREDENTIALS
      await expect(
        auth.login({ username: 'nobody', password: 'some-password-1234' }),
      ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });

      // Logout removes session
      expect(auth.logout(login.sessionToken)).toBe(true);
      expect(auth.verifySession(login.sessionToken)).toBeNull();
    } finally {
      closeDatabase(db);
    }
  });
});

describe('Shifts, expenses, history queries, fuel anchors & preferences', () => {
  it('enforces cross-user isolation, LIKE escaping, pagination, tax years, and preferences', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const auth = createAuthService(db, { bootstrapToken: 'boot-123456' });
      const alice = await auth.bootstrapAdmin({
        username: 'alice',
        password: 'alice-strong-password-123',
        bootstrapToken: 'boot-123456',
      });
      const invite = auth.createInvite(alice.id);
      const bob = await auth.registerWithInvite({
        username: 'bob',
        password: 'bob-strong-password-12345',
        inviteToken: invite.token,
      });

      const s1 = createShift(db, alice.id, {
        shiftDate: '2026-12-01',
        platform: 'Uber',
        startOdometer: 1000,
        endOdometer: 1050,
        grossCents: 10000,
        tipsCents: 2000,
        notes: '100% surge_bonus',
      });
      createShift(db, alice.id, {
        shiftDate: '2025-11-15',
        platform: 'DoorDash',
        startOdometer: 900,
        endOdometer: 925,
        grossCents: 5000,
        notes: 'rainy night',
      });

      // Cross-user isolation
      expect(listShifts(db, bob.id)).toHaveLength(0);
      expect(updateShift(db, bob.id, s1.id, {
        shiftDate: '2026-12-01',
        platform: 'Lyft',
        startOdometer: 1000,
        endOdometer: 1050,
        grossCents: 100,
      })).toBeNull();
      expect(deleteShift(db, bob.id, s1.id)).toBe(false);

      // LIKE wildcard escaping (literal "100%" matches only s1)
      const likePage = listShiftsPage(db, alice.id, { query: '100%' });
      expect(likePage.totalCount).toBe(1);
      expect(likePage.shifts[0]?.id).toBe(s1.id);

      // Pagination
      const page1 = listShiftsPage(db, alice.id, { limit: 1, offset: 0 });
      expect(page1.shifts).toHaveLength(1);
      expect(page1.hasMore).toBe(true);
      expect(page1.nextOffset).toBe(1);
      expect(page1.availablePlatforms).toEqual(['DoorDash', 'Uber']);

      // Expenses + receipt export query + fuel anchors
      const eAnchor = createExpense(db, alice.id, {
        expenseDate: '2026-11-20',
        category: 'fuel',
        amountCents: 4000,
        store: 'Costco',
        odometer: 950,
        fuelGallons: 10,
        isFullTank: true,
      });
      const ePartial = createExpense(db, alice.id, {
        expenseDate: '2026-11-25',
        category: 'fuel',
        amountCents: 1500,
        store: 'Shell',
        odometer: 980,
        fuelGallons: 4,
        isFullTank: false,
      });
      const eCurr = createExpense(db, alice.id, {
        expenseDate: '2026-12-02',
        category: 'fuel',
        amountCents: 3000,
        store: 'BP',
        odometer: 1050,
        fuelGallons: 8,
        isFullTank: true,
        notes: '50_off promo',
      });

      expect(listExpenses(db, bob.id)).toHaveLength(0);
      expect(deleteExpense(db, bob.id, eCurr.id)).toBe(false);

      const updated = updateExpense(db, alice.id, eCurr.id, {
        expenseDate: '2026-12-02',
        category: 'fuel',
        amountCents: 3200,
        store: 'BP',
        odometer: 1050,
        fuelGallons: 8,
        isFullTank: true,
        notes: '50_off promo',
      });
      expect(updated?.amountCents).toBe(3200);

      const anchors = listFuelAnchorChainBefore(db, alice.id, '2026-12-01');
      expect(anchors.map((a) => a.id)).toEqual([eAnchor.id, ePartial.id]);

      const expPage = listExpensesPage(db, alice.id, { query: '50_off' });
      expect(expPage.totalCount).toBe(1);
      expect(expPage.expenses[0]?.id).toBe(eCurr.id);

      upsertExpenseReceipt(db, alice.id, eCurr.id, {
        id: 'rec-exp-1',
        mimeType: 'image/jpeg',
        sizeBytes: 2048,
        storageKey: `${alice.id}/rec-exp-1.jpg`,
      });
      const exportRows = listExpensesWithReceiptStorage(db, alice.id, {
        fromDate: '2026-01-01',
      });
      expect(exportRows).toHaveLength(3);
      expect(exportRows.find((r) => r.id === eCurr.id)?.receiptStorageKey).toBe(
        `${alice.id}/rec-exp-1.jpg`,
      );

      expect(listAvailableTaxYears(db, alice.id)).toEqual([2026, 2025]);

      // Preferences merge
      const defaults = getUserPreferences(db, alice.id);
      expect(defaults.goalEnabled).toBe(false);
      expect(defaults.goalBasis).toBe('income');

      const prefs1 = updateUserPreferences(db, alice.id, {
        goalEnabled: true,
        dailyGoalCents: 20000,
      });
      expect(prefs1.goalEnabled).toBe(true);
      expect(prefs1.dailyGoalCents).toBe(20000);
      expect(prefs1.weeklyGoalCents).toBeNull();

      const prefs2 = updateUserPreferences(db, alice.id, {
        weeklyGoalCents: 100000,
        goalBasis: 'net',
      });
      expect(prefs2.dailyGoalCents).toBe(20000);
      expect(prefs2.weeklyGoalCents).toBe(100000);
      expect(prefs2.goalBasis).toBe('net');
    } finally {
      closeDatabase(db);
    }
  });
});
