import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/core/index.js';
import {
  deleteImportPreset,
  listImportPresets,
  saveImportPreset,
} from '../../src/core/import/presets.js';

describe('import presets', () => {
  it('saves, lists by entity type, and deletes presets scoped to the user', () => {
    const { db } = openDatabase(':memory:');
    try {
      db.prepare(`INSERT INTO users (id, username, password_hash, role, created_at) VALUES ('u1', 'driver', 'hash', 'admin', '2026-12-01T00:00:00.000Z')`).run();

      const shiftPreset = saveImportPreset(db, 'u1', {
        name: 'Uber weekly',
        entityType: 'shift',
        columnMapping: { date: 'Trip date', gross: 'Pay' },
      });
      const expensePreset = saveImportPreset(db, 'u1', {
        name: 'Bank CSV',
        entityType: 'expense',
        columnMapping: { date: 'Posted', amount: 'Amount' },
      });

      expect(shiftPreset.columnMapping).toEqual({ date: 'Trip date', gross: 'Pay' });
      expect(listImportPresets(db, 'u1').map((p) => p.id)).toContain(shiftPreset.id);
      expect(listImportPresets(db, 'u1', 'expense').map((p) => p.id)).toEqual([expensePreset.id]);
      expect(listImportPresets(db, 'someone-else')).toEqual([]);

      expect(deleteImportPreset(db, 'someone-else', shiftPreset.id)).toBe(false);
      expect(deleteImportPreset(db, 'u1', shiftPreset.id)).toBe(true);
      expect(deleteImportPreset(db, 'u1', shiftPreset.id)).toBe(false);
    } finally {
      db.close();
    }
  });

  it('rejects empty names and empty mappings', () => {
    const { db } = openDatabase(':memory:');
    try {
      db.prepare(`INSERT INTO users (id, username, password_hash, role, created_at) VALUES ('u1', 'driver', 'hash', 'admin', '2026-12-01T00:00:00.000Z')`).run();
      expect(() => saveImportPreset(db, 'u1', { name: '  ', entityType: 'shift', columnMapping: { date: 'Date' } })).toThrow();
      expect(() => saveImportPreset(db, 'u1', { name: 'Blank', entityType: 'shift', columnMapping: {} })).toThrow();
    } finally {
      db.close();
    }
  });

  it('tolerates a corrupt stored mapping by listing an empty mapping', () => {
    const { db } = openDatabase(':memory:');
    try {
      db.prepare(`INSERT INTO users (id, username, password_hash, role, created_at) VALUES ('u1', 'driver', 'hash', 'admin', '2026-12-01T00:00:00.000Z')`).run();
      db.prepare(`INSERT INTO import_presets (id, user_id, name, entity_type, column_mapping, created_at, updated_at)
                  VALUES ('p1', 'u1', 'Broken', 'shift', '{not json', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`).run();
      expect(listImportPresets(db, 'u1')[0]?.columnMapping).toEqual({});
    } finally {
      db.close();
    }
  });
});
