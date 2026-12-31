/**
 * Import preset repository: save, list, and delete CSV import mapping presets.
 */
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from '../db/client.js';
import { z } from 'zod';

export interface ImportPreset {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly entityType: 'shift' | 'expense';
  readonly columnMapping: string;
  readonly dateFormat?: string;
  readonly amountField?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

const newPresetSchema = z.object({
  name: z.string().trim().min(1).max(100),
  entityType: z.enum(['shift', 'expense']),
  columnMapping: z.string().trim(),
  dateFormat: z.string().trim().optional(),
  amountField: z.string().trim().optional(),
});

/**
 * Save a new import preset.
 */
export function saveImportPreset(
  db: DatabaseSync,
  userId: string,
  input: { name: string; entityType: 'shift' | 'expense'; columnMapping: string; dateFormat?: string; amountField?: string },
): ImportPreset {
  const parsed = newPresetSchema.parse(input);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  return withTransaction(db, () => {
    db.prepare(
      `INSERT INTO import_presets (id, user_id, name, entity_type, column_mapping, date_format, amount_field, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      userId,
      parsed.name,
      parsed.entityType,
      parsed.columnMapping,
      parsed.dateFormat ?? null,
      parsed.amountField ?? null,
      now,
      now
    );

    return {
      id,
      userId,
      name: parsed.name,
      entityType: parsed.entityType,
      columnMapping: parsed.columnMapping,
      dateFormat: parsed.dateFormat,
      amountField: parsed.amountField,
      createdAt: now,
      updatedAt: now,
    };
  });
}

/**
 * List all import presets for a user.
 */
export function listImportPresets(db: DatabaseSync, userId: string, entityType?: 'shift' | 'expense'): ImportPreset[] {
  let sql = `SELECT id, user_id, name, entity_type, column_mapping, date_format, amount_field, created_at, updated_at
             FROM import_presets WHERE user_id = ?`;
  const params = [userId];

  if (entityType) {
    sql += ' AND entity_type = ?';
    params.push(entityType);
  }

  sql += ' ORDER BY updated_at DESC';

  return db.prepare(sql).all(...params).map(row => ({
    id: row.id,
    userId: row.user_id,
    name: row.name,
    entityType: row.entity_type,
    columnMapping: row.column_mapping,
    dateFormat: row.date_format,
    amountField: row.amount_field,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

/**
 * Delete an import preset by ID.
 */
export function deleteImportPreset(db: DatabaseSync, userId: string, presetId: string): boolean {
  const result = db.prepare(
    'DELETE FROM import_presets WHERE id = ? AND user_id = ?'
  ).run(presetId, userId);

  return Number(result.changes) > 0;
}