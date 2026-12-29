import { describe, expect, it } from 'vitest';
import {
  closeDatabase,
  createAuthService,
  createExpense,
  deleteExpenseReceipt,
  deleteExpenseWithReceipt,
  getExpenseById,
  getExpenseReceipt,
  listExpenses,
  openDatabase,
  upsertExpenseReceipt,
} from '../../src/core/index.js';

describe('Receipts DB repository & cascade integrity', () => {
  it('attaches, replaces, isolates across users, and cascades on delete', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const auth = createAuthService(db, { bootstrapToken: 'bootstrap-secret-123456' });
      const admin = await auth.bootstrapAdmin({
        username: 'driver1',
        password: 'correct-horse-battery-staple',
        bootstrapToken: 'bootstrap-secret-123456',
      });
      const invite = auth.createInvite(admin.id);
      const other = await auth.registerWithInvite({
        username: 'driver2',
        password: 'other-horse-battery-staple',
        inviteToken: invite.token,
      });

      const expense = createExpense(db, admin.id, {
        expenseDate: '2026-12-28',
        category: 'fuel',
        amountCents: 4250,
        store: 'Shell',
        odometer: 12000,
        fuelGallons: 10.5,
        notes: 'Shell',
      });
      expect(expense.receipt).toBeNull();

      // Other user cannot attach, read, or delete receipt for admin's expense
      expect(
        upsertExpenseReceipt(db, other.id, expense.id, {
          id: 'rec-evil',
          mimeType: 'image/jpeg',
          sizeBytes: 100,
          storageKey: `${other.id}/rec-evil.jpg`,
        }),
      ).toBeNull();

      const first = upsertExpenseReceipt(db, admin.id, expense.id, {
        id: 'rec-1',
        mimeType: 'image/jpeg',
        sizeBytes: 1234,
        storageKey: `${admin.id}/rec-1.jpg`,
      });
      expect(first?.replacedStorageKey).toBeNull();

      expect(getExpenseReceipt(db, other.id, expense.id)).toBeNull();
      expect(deleteExpenseReceipt(db, other.id, expense.id)).toEqual({
        deleted: false,
        storageKey: null,
      });

      const listed = listExpenses(db, admin.id);
      expect(listed).toHaveLength(1);
      expect(listed[0]?.receipt).toEqual({
        id: 'rec-1',
        mimeType: 'image/jpeg',
        sizeBytes: 1234,
        createdAt: first?.receipt.createdAt,
      });

      const replaced = upsertExpenseReceipt(db, admin.id, expense.id, {
        id: 'rec-2',
        mimeType: 'image/png',
        sizeBytes: 2048,
        storageKey: `${admin.id}/rec-2.png`,
      });
      expect(replaced?.replacedStorageKey).toBe(`${admin.id}/rec-1.jpg`);
      expect(getExpenseById(db, admin.id, expense.id)?.receipt?.id).toBe('rec-2');

      const removedReceipt = deleteExpenseReceipt(db, admin.id, expense.id);
      expect(removedReceipt).toEqual({
        deleted: true,
        storageKey: `${admin.id}/rec-2.png`,
      });
      expect(getExpenseReceipt(db, admin.id, expense.id)).toBeNull();

      upsertExpenseReceipt(db, admin.id, expense.id, {
        id: 'rec-3',
        mimeType: 'image/webp',
        sizeBytes: 512,
        storageKey: `${admin.id}/rec-3.webp`,
      });
      const deletedExpense = deleteExpenseWithReceipt(db, admin.id, expense.id);
      expect(deletedExpense).toEqual({
        deleted: true,
        storageKey: `${admin.id}/rec-3.webp`,
      });
      expect(getExpenseReceipt(db, admin.id, expense.id)).toBeNull();
    } finally {
      closeDatabase(db);
    }
  });
});
