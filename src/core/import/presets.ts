/**
 * Import preset repository: save, list, and delete CSV import mapping presets.
 * The column mapping is stored as one JSON string (target field → header),
 * matching the shape used by the wizard and the API.
 */
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from '../db/client.js';
import { z } from 'zod';
import type { ColumnMapping, ImportEntityType } from './csv.js';

export interface ImportPreset {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly entityType: ImportEntityType;
  readonly columnMapping: ColumnMapping;
  readonly createdAt: string;
  readonly updatedAt: string;
}

const newPresetSchema = z.object({
  name: z.string().trim().min(1).max(100),
  entityType: z.enum(['shift', 'expense']),
  columnMapping: z.record(z.string(), z.string().trim().min(1)).refine(
    (m) => Object.keys(m).length > 0,
    'Column mapping must include at least one field',
  ),
});

export function saveImportPreset(
  db: DatabaseSync,
  userId: string,
  input: { name: string; entityType: ImportEntityType; columnMapping: ColumnMapping },
): ImportPreset {
  const parsed = newPresetSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? 'Invalid import preset');
  }
  const data = parsed.data;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  return withTransaction(db, () => {
    db.prepare(
      `INSERT INTO import_presets (id, user_id, name, entity_type, column_mapping, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, userId, data.name, data.entityType, JSON.stringify(data.columnMapping), now, now);

    return {
      id,
      userId,
      name: data.name,
      entityType: data.entityType,
      columnMapping: data.columnMapping,
      createdAt: now,
      updatedAt: now,
    };
  });
}

export function listImportPresets(
  db: DatabaseSync,
  userId: string,
  entityType?: ImportEntityType,
): ImportPreset[] {
  let sql = `SELECT id, user_id, name, entity_type, column_mapping, created_at, updated_at
             FROM import_presets WHERE user_id = ?`;
  const params: string[] = [userId];
  if (entityType) {
    sql += ' AND entity_type = ?';
    params.push(entityType);
  }
  sql += ' ORDER BY updated_at DESC';

  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name),
    entityType: row.entity_type as ImportEntityType,
    columnMapping: parseStoredMapping(row.column_mapping),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }));
}

export function deleteImportPreset(db: DatabaseSync, userId: string, presetId: string): boolean {
  const result = db
    .prepare('DELETE FROM import_presets WHERE id = ? AND user_id = ?')
    .run(presetId, userId);
  return Number(result.changes) > 0;
}

function parseStoredMapping(raw: unknown): ColumnMapping {
  if (typeof raw !== 'string') return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.fromEntries(
        Object.entries(parsed as Record<string, unknown>).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      );
    }
  } catch {
    // Corrupt preset mapping falls back to empty rather than crashing the list.
  }
  return {};
}
