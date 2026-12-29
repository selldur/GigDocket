import type { DatabaseSync } from 'node:sqlite';
import type { ReceiptMimeType, ReceiptRecord } from '../types.js';
import { withTransaction } from './client.js';
import { mapReceiptRow } from './rowMappers.js';

/** Input for creating or replacing an expense receipt record. */
export interface UpsertReceiptInput {
  readonly id: string;
  readonly mimeType: ReceiptMimeType;
  readonly sizeBytes: number;
  readonly storageKey: string;
}

/**
 * Inserts or replaces the receipt metadata for an expense owned by `userId`.
 * Returns null when the expense does not exist or is not owned by `userId`.
 */
export function upsertExpenseReceipt(
  db: DatabaseSync,
  userId: string,
  expenseId: string,
  input: UpsertReceiptInput,
): { receipt: ReceiptRecord; replacedStorageKey: string | null } | null {
  const now = new Date().toISOString();

  return withTransaction(db, () => {
    const expenseRow = db
      .prepare('SELECT id FROM expenses WHERE id = ? AND user_id = ?')
      .get(expenseId, userId);
    if (!expenseRow) {
      return null;
    }

    const existingRow = db
      .prepare('SELECT storage_key FROM receipts WHERE expense_id = ? AND user_id = ?')
      .get(expenseId, userId) as { storage_key?: unknown } | undefined;

    const replacedStorageKey =
      existingRow && typeof existingRow.storage_key === 'string'
        ? existingRow.storage_key
        : null;

    db.prepare(
      `INSERT INTO receipts (
        id, expense_id, user_id, mime_type, size_bytes, storage_key, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(expense_id) DO UPDATE SET
        id = excluded.id,
        mime_type = excluded.mime_type,
        size_bytes = excluded.size_bytes,
        storage_key = excluded.storage_key,
        created_at = excluded.created_at`,
    ).run(
      input.id,
      expenseId,
      userId,
      input.mimeType,
      input.sizeBytes,
      input.storageKey,
      now,
    );

    return {
      receipt: {
        id: input.id,
        expenseId,
        userId,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        storageKey: input.storageKey,
        createdAt: now,
      },
      replacedStorageKey,
    };
  });
}

/** Fetches the receipt record for an expense owned by `userId`, or null if none. */
export function getExpenseReceipt(
  db: DatabaseSync,
  userId: string,
  expenseId: string,
): ReceiptRecord | null {
  const row = db
    .prepare(
      `SELECT id, expense_id, user_id, mime_type, size_bytes, storage_key, created_at
       FROM receipts
       WHERE expense_id = ? AND user_id = ?`,
    )
    .get(expenseId, userId);
  return row ? mapReceiptRow(row) : null;
}

/** Deletes the receipt record for an expense owned by `userId`. */
export function deleteExpenseReceipt(
  db: DatabaseSync,
  userId: string,
  expenseId: string,
): { deleted: boolean; storageKey: string | null } {
  return withTransaction(db, () => {
    const existingRow = db
      .prepare('SELECT storage_key FROM receipts WHERE expense_id = ? AND user_id = ?')
      .get(expenseId, userId) as { storage_key?: unknown } | undefined;

    const result = db
      .prepare('DELETE FROM receipts WHERE expense_id = ? AND user_id = ?')
      .run(expenseId, userId);
    const deleted = Number(result.changes) > 0;
    const storageKey =
      deleted && existingRow && typeof existingRow.storage_key === 'string'
        ? existingRow.storage_key
        : null;

    return { deleted, storageKey };
  });
}
