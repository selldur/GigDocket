import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from '../db/client.js';
import type { ImportEntityType } from './csv.js';

export interface ImportBatch {
  readonly id: string;
  readonly userId: string;
  readonly entityType: ImportEntityType;
  readonly fileName: string | null;
  readonly importedCount: number;
  readonly duplicateCount: number;
  readonly errorCount: number;
  readonly createdAt: string;
}

/** Sanitizes a client-supplied file name to a safe basename (max 120 chars). */
export function sanitizeFileName(raw: string | undefined): string | null {
  if (!raw) return null;
  const base = raw.split(/[\\/]/).pop()?.trim() ?? '';
  const cleaned = base.replace(/[\0-\x1f\x7f]/g, '').slice(0, 120);
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Records an import batch inside the caller's transaction. Callers must invoke
 * this within `withTransaction` so the batch row and its created rows commit
 * or roll back together. Zero-import batches are never recorded.
 */
export function recordImportBatch(
  db: DatabaseSync,
  input: {
    readonly userId: string;
    readonly entityType: ImportEntityType;
    readonly fileName: string | null;
    readonly importedCount: number;
    readonly duplicateCount: number;
    readonly errorCount: number;
    readonly columnMapping: Readonly<Record<string, string>>;
    readonly createdRowIds: readonly string[];
  },
): string | null {
  if (input.createdRowIds.length === 0) return null;
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO import_batches (
       id, user_id, entity_type, file_name, imported_count, duplicate_count,
       error_count, column_mapping, created_row_ids, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.userId,
    input.entityType,
    input.fileName,
    input.importedCount,
    input.duplicateCount,
    input.errorCount,
    JSON.stringify(input.columnMapping),
    JSON.stringify(input.createdRowIds),
    new Date().toISOString(),
  );
  return id;
}

/** Lists recent undoable import batches for `userId`, newest first. */
export function listImportBatches(
  db: DatabaseSync,
  userId: string,
  entityType?: ImportEntityType,
  limit = 20,
): ImportBatch[] {
  const safeLimit = Math.min(Math.max(Math.trunc(limit) || 20, 1), 100);
  let sql = `SELECT id, user_id, entity_type, file_name, imported_count,
             duplicate_count, error_count, created_at
             FROM import_batches WHERE user_id = ?`;
  const params: Array<string | number> = [userId];
  if (entityType) {
    sql += ' AND entity_type = ?';
    params.push(entityType);
  }
  sql += ' ORDER BY created_at DESC LIMIT ?';
  params.push(safeLimit);

  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: String(row.id),
    userId: String(row.user_id),
    entityType: row.entity_type as ImportEntityType,
    fileName: typeof row.file_name === 'string' ? row.file_name : null,
    importedCount: Number(row.imported_count ?? 0),
    duplicateCount: Number(row.duplicate_count ?? 0),
    errorCount: Number(row.error_count ?? 0),
    createdAt: String(row.created_at),
  }));
}

interface UndoOutcome {
  readonly batchId: string;
  readonly entityType: ImportEntityType;
  readonly deletedCount: number;
  readonly alreadyMissingCount: number;
  readonly receiptStorageKeys: readonly string[];
}

/**
 * Deletes exactly the rows a batch created (strictly scoped to `userId`), then
 * deletes the batch record. Returns null when the batch does not exist or is
 * not owned by `userId`. Receipt storage keys are returned for post-commit
 * file cleanup by the server layer.
 */
export function undoImportBatch(
  db: DatabaseSync,
  userId: string,
  batchId: string,
): UndoOutcome | null {
  return withTransaction(db, () => {
    const row = db
      .prepare('SELECT id, entity_type, created_row_ids FROM import_batches WHERE id = ? AND user_id = ?')
      .get(batchId, userId) as { id?: unknown; entity_type?: unknown; created_row_ids?: unknown } | undefined;
    if (!row || typeof row.id !== 'string' || typeof row.entity_type !== 'string') {
      return null;
    }
    const entityType = row.entity_type as ImportEntityType;
    const createdRowIds = parseCreatedRowIds(row.created_row_ids);

    let receiptStorageKeys: string[] = [];
    if (entityType === 'expense' && createdRowIds.length > 0) {
      const chunkSize = 500;
      for (let i = 0; i < createdRowIds.length; i += chunkSize) {
        const chunk = createdRowIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(', ');
        const receiptRows = db
          .prepare(`SELECT storage_key FROM receipts WHERE expense_id IN (${placeholders}) AND user_id = ?`)
          .all(...chunk, userId) as Array<Record<string, unknown>>;
        for (const r of receiptRows) {
          if (typeof r.storage_key === 'string' && r.storage_key.length > 0) {
            receiptStorageKeys.push(r.storage_key);
          }
        }
      }
    }

    const deleteStmt =
      entityType === 'shift'
        ? db.prepare('DELETE FROM shifts WHERE id = ? AND user_id = ?')
        : db.prepare('DELETE FROM expenses WHERE id = ? AND user_id = ?');
    let deletedCount = 0;
    for (const id of createdRowIds) {
      const result = deleteStmt.run(id, userId);
      deletedCount += Number(result.changes ?? 0);
    }

    db.prepare('DELETE FROM import_batches WHERE id = ? AND user_id = ?').run(batchId, userId);
    return {
      batchId,
      entityType,
      deletedCount,
      alreadyMissingCount: Math.max(0, createdRowIds.length - deletedCount),
      receiptStorageKeys,
    };
  });
}

function parseCreatedRowIds(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0);
  } catch {
    return [];
  }
}
