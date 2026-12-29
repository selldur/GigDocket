import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type {
  NewVehicleInput,
  UpdateVehicleInput,
  Vehicle,
} from '../vehicleTypes.js';
import { withTransaction } from './client.js';
import { asNullableString, asNumber, asString } from './rowMappers.js';

/** Validates a new vehicle payload. */
export const newVehicleSchema: z.ZodType<NewVehicleInput> = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Vehicle name is required')
    .max(64, 'Vehicle name must be at most 64 characters'),
  isDefault: z.boolean().optional(),
});

/** Validates a partial update payload for an existing vehicle. */
export const updateVehicleSchema: z.ZodType<UpdateVehicleInput> = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Vehicle name is required')
      .max(64, 'Vehicle name must be at most 64 characters')
      .optional(),
    isDefault: z.boolean().optional(),
    archived: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.isDefault !== undefined ||
      data.archived !== undefined,
    'At least one vehicle field is required',
  );

/** Maps a SQLite `vehicles` row into a domain `Vehicle`. */
function mapVehicleRow(row: Record<string, unknown>): Vehicle {
  return {
    id: asString(row.id, 'id'),
    userId: asString(row.user_id, 'user_id'),
    name: asString(row.name, 'name'),
    isDefault: asNumber(row.is_default, 'is_default') === 1,
    archivedAt: asNullableString(row.archived_at, 'archived_at'),
    createdAt: asString(row.created_at, 'created_at'),
    updatedAt: asString(row.updated_at, 'updated_at'),
  };
}

/** Lists vehicles strictly scoped to `userId`, active and default first. */
export function listVehicles(
  db: DatabaseSync,
  userId: string,
  options: { readonly includeArchived?: boolean } = {},
): Vehicle[] {
  const archivedClause = options.includeArchived ? '' : ' AND archived_at IS NULL';
  const rows = db
    .prepare(
      `SELECT id, user_id, name, is_default, archived_at, created_at, updated_at
       FROM vehicles
       WHERE user_id = ?${archivedClause}
       ORDER BY archived_at IS NOT NULL ASC, is_default DESC, created_at ASC`,
    )
    .all(userId);
  return rows.map(mapVehicleRow);
}

/** Returns a single vehicle owned by `userId`, or null if not found. */
export function getVehicleById(
  db: DatabaseSync,
  userId: string,
  vehicleId: string,
): Vehicle | null {
  const row = db
    .prepare(
      `SELECT id, user_id, name, is_default, archived_at, created_at, updated_at
       FROM vehicles
       WHERE id = ? AND user_id = ?`,
    )
    .get(vehicleId, userId);
  return row ? mapVehicleRow(row) : null;
}

/**
 * Verifies that a non-null `vehicleId` belongs to `userId` to prevent IDOR.
 * Returns `null` when `vehicleId` is null or undefined.
 */
export function assertOwnedVehicleId(
  db: DatabaseSync,
  userId: string,
  vehicleId: string | null | undefined,
): string | null {
  if (vehicleId === null || vehicleId === undefined) {
    return null;
  }
  const row = db
    .prepare('SELECT id FROM vehicles WHERE id = ? AND user_id = ?')
    .get(vehicleId, userId);
  if (!row) {
    throw new Error('Vehicle not found');
  }
  return vehicleId;
}

/**
 * Creates a vehicle owned by `userId`.
 * Automatically sets `is_default = 1` when requested or when the user has 0 active vehicles.
 */
export function createVehicle(
  db: DatabaseSync,
  userId: string,
  input: NewVehicleInput,
): Vehicle {
  const parsed = newVehicleSchema.parse(input);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  return withTransaction(db, () => {
    const activeCountRow = db
      .prepare(
        'SELECT COUNT(*) AS cnt FROM vehicles WHERE user_id = ? AND archived_at IS NULL',
      )
      .get(userId);
    const activeCount = activeCountRow ? asNumber(activeCountRow.cnt, 'cnt') : 0;
    const isDefault = parsed.isDefault === true || activeCount === 0;

    if (isDefault) {
      db.prepare('UPDATE vehicles SET is_default = 0 WHERE user_id = ?').run(userId);
    }

    db.prepare(
      `INSERT INTO vehicles (
        id, user_id, name, is_default, archived_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, NULL, ?, ?)`,
    ).run(id, userId, parsed.name, isDefault ? 1 : 0, now, now);

    return {
      id,
      userId,
      name: parsed.name,
      isDefault,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
  });
}

/**
 * Updates a vehicle owned by `userId`, enforcing the single-default invariant.
 * Archiving a vehicle always clears `is_default`.
 */
export function updateVehicle(
  db: DatabaseSync,
  userId: string,
  vehicleId: string,
  input: UpdateVehicleInput,
): Vehicle | null {
  const parsed = updateVehicleSchema.parse(input);
  const now = new Date().toISOString();

  return withTransaction<Vehicle | null>(db, () => {
    const existing = getVehicleById(db, userId, vehicleId);
    if (!existing) {
      return null;
    }

    const nextName = parsed.name ?? existing.name;
    const nextArchivedAt =
      parsed.archived === undefined
        ? existing.archivedAt
        : parsed.archived
          ? (existing.archivedAt ?? now)
          : null;
    const nextIsDefault =
      nextArchivedAt !== null
        ? false
        : parsed.isDefault !== undefined
          ? parsed.isDefault
          : existing.isDefault;

    if (nextIsDefault) {
      db.prepare(
        'UPDATE vehicles SET is_default = 0 WHERE user_id = ? AND id != ?',
      ).run(userId, vehicleId);
    }

    db.prepare(
      `UPDATE vehicles
       SET name = ?, is_default = ?, archived_at = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(nextName, nextIsDefault ? 1 : 0, nextArchivedAt, now, vehicleId, userId);

    return {
      ...existing,
      name: nextName,
      isDefault: nextIsDefault,
      archivedAt: nextArchivedAt,
      updatedAt: now,
    };
  });
}

/** Deletes a vehicle owned by `userId`. Linked shifts/expenses become `vehicle_id = NULL`. */
export function deleteVehicle(
  db: DatabaseSync,
  userId: string,
  vehicleId: string,
): boolean {
  const result = db
    .prepare('DELETE FROM vehicles WHERE id = ? AND user_id = ?')
    .run(vehicleId, userId);
  return Number(result.changes) > 0;
}
