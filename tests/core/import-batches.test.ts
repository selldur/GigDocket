import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/core/index.js';
import { parseCsv } from '../../src/core/import/csv.js';
import { commitImport } from '../../src/core/import/importEngine.js';
import { listImportBatches, sanitizeFileName, undoImportBatch } from '../../src/core/import/batches.js';

const SHIFT_MAPPING = {
  date: 'Date', platform: 'Platform', startOdometer: 'Start',
  endOdometer: 'End', gross: 'Pay', tips: 'Tips', stops: 'Stops', notes: 'Notes',
};

const SHIFT_CSV = [
  'Date,Platform,Start,End,Pay,Tips,Stops,Notes',
  '2026-12-10,Uber,1000,1080,"$110.00",20,5,evening',
  '2026-12-11,Uber,1080,1150,95.50,,3,',
  '2026-12-11,Uber,1080,1150,95.50,,3,in-file duplicate',
  'not-a-date,Uber,1150,1200,70.00,,1,bad date',
].join('\n');

const EXPENSE_MAPPING = {
  date: 'Date', category: 'Category', amount: 'Amount', store: 'Store',
  odometer: 'Odometer', fuelGallons: 'Gallons', isFullTank: 'Full tank',
};

const EXPENSE_CSV = [
  'Date,Category,Amount,Store,Odometer,Gallons,Full tank',
  '2026-12-10,Fuel,45.10,Shell,1080,12.4,yes',
  '2026-12-11,Supplies,9.99,AutoZone,,,',
].join('\n');

function freshDb() {
  const { db } = openDatabase(':memory:');
  db.prepare(`INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)`).run('u1', 'driver', 'hash', 'admin', '2026-12-01T00:00:00.000Z');
  db.prepare(`INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)`).run('u2', 'other', 'hash', 'member', '2026-12-01T00:00:00.000Z');
  return db;
}

describe('import batch recording', () => {
  it('records only created row ids (never duplicates or errors) and returns the batch id', () => {
    const db = freshDb();
    try {
      const parsed = parseCsv(SHIFT_CSV);
      const result = commitImport(db, 'u1', parsed, SHIFT_MAPPING, 'shift', '../uber-export.csv');
      expect(result).toMatchObject({ importedCount: 2, duplicateCount: 1, errorCount: 1, errors: [] });
      expect(result.batchId).not.toBeNull();

      const batches = listImportBatches(db, 'u1', 'shift');
      expect(batches).toHaveLength(1);
      expect(batches[0]).toMatchObject({
        importedCount: 2, duplicateCount: 1, errorCount: 1, fileName: 'uber-export.csv',
      });

      const row = db.prepare('SELECT created_row_ids FROM import_batches WHERE id = ?').get(result.batchId!) as { created_row_ids: string } | undefined;
      const ids = JSON.parse((row as { created_row_ids: string }).created_row_ids) as string[];
      expect(ids).toHaveLength(2);
      const storedIds = db.prepare('SELECT id FROM shifts WHERE user_id = ? ORDER BY shift_date').all('u1') as Array<{ id: string }>;
      expect(new Set(ids)).toEqual(new Set(storedIds.map((r) => r.id)));
    } finally {
      db.close();
    }
  });

  it('does not record a batch when nothing was imported', () => {
    const db = freshDb();
    try {
      const parsed = parseCsv(SHIFT_CSV);
      commitImport(db, 'u1', parsed, SHIFT_MAPPING, 'shift');
      const second = commitImport(db, 'u1', parsed, SHIFT_MAPPING, 'shift');
      expect(second.importedCount).toBe(0);
      expect(second.batchId).toBeNull();
      expect(listImportBatches(db, 'u1', 'shift')).toHaveLength(1);
    } finally {
      db.close();
    }
  });

  it('sanitizes file names to safe basenames', () => {
    expect(sanitizeFileName('../secret.csv')).toBe('secret.csv');
    expect(sanitizeFileName('C:\\Users\\driver\\export.csv')).toBe('export.csv');
    expect(sanitizeFileName('')).toBeNull();
    expect(sanitizeFileName(undefined)).toBeNull();
    expect(sanitizeFileName('a'.repeat(200))!.length).toBe(120);
  });
});

describe('undoImportBatch', () => {
  it('deletes exactly the rows the batch created and removes the batch record', () => {
    const db = freshDb();
    try {
      const result = commitImport(db, 'u1', parseCsv(SHIFT_CSV), SHIFT_MAPPING, 'shift');
      expect(result.batchId).not.toBeNull();

      // A manually-created shift must survive the undo.
      db.prepare(
        `INSERT INTO shifts (id, user_id, shift_date, platform, start_odometer, end_odometer, gross_cents, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run('manual-1', 'u1', '2026-12-12', 'Lyft', 1200, 1250, 5000, '2026-12-12T00:00:00.000Z', '2026-12-12T00:00:00.000Z');

      const outcome = undoImportBatch(db, 'u1', result.batchId!);
      expect(outcome).toMatchObject({ deletedCount: 2, alreadyMissingCount: 0, entityType: 'shift' });
      const remaining = db.prepare('SELECT id FROM shifts WHERE user_id = ?').all('u1') as Array<{ id: string }>;
      expect(remaining).toEqual([{ id: 'manual-1' }]);
      expect(listImportBatches(db, 'u1')).toHaveLength(0);
    } finally {
      db.close();
    }
  });

  it('deletes imported expenses and cascades their receipts', () => {
    const db = freshDb();
    try {
      const result = commitImport(db, 'u1', parseCsv(EXPENSE_CSV), EXPENSE_MAPPING, 'expense');
      expect(result.importedCount).toBe(2);
      const expenseId = (db.prepare('SELECT id FROM expenses WHERE user_id = ? AND category = ?').get('u1', 'fuel') as { id: string }).id;
      db.prepare(
        `INSERT INTO receipts (id, expense_id, user_id, mime_type, size_bytes, storage_key, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run('r1', expenseId, 'u1', 'image/jpeg', 123, 'u1/r1.jpg', '2026-12-10T00:00:00.000Z');

      const outcome = undoImportBatch(db, 'u1', result.batchId!);
      expect(outcome).toMatchObject({ deletedCount: 2, entityType: 'expense' });
      expect(outcome?.receiptStorageKeys).toEqual(['u1/r1.jpg']);
      expect(db.prepare('SELECT COUNT(*) AS n FROM expenses WHERE user_id = ?').get('u1')).toEqual({ n: 0 });
      expect(db.prepare('SELECT COUNT(*) AS n FROM receipts WHERE user_id = ?').get('u1')).toEqual({ n: 0 });
    } finally {
      db.close();
    }
  });

  it('reports already-missing rows and refuses cross-user undo', () => {
    const db = freshDb();
    try {
      const result = commitImport(db, 'u1', parseCsv(SHIFT_CSV), SHIFT_MAPPING, 'shift');
      // Delete one imported row out-of-band before undoing.
      db.prepare('DELETE FROM shifts WHERE id IN (SELECT id FROM shifts WHERE user_id = ? LIMIT 1)').run('u1');

      expect(undoImportBatch(db, 'u2', result.batchId!)).toBeNull();
      const outcome = undoImportBatch(db, 'u1', result.batchId!);
      expect(outcome).toMatchObject({ deletedCount: 1, alreadyMissingCount: 1 });
      expect(undoImportBatch(db, 'u1', result.batchId!)).toBeNull();
    } finally {
      db.close();
    }
  });
});
