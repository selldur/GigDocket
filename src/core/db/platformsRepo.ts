import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import {
  DEFAULT_GIG_PLATFORMS,
  type GigPlatform,
  type NewGigPlatformInput,
  type ReorderGigPlatformsInput,
  type UpdateGigPlatformInput,
} from '../platformTypes.js';
import { withTransaction } from './client.js';
import { asNullableString, asNumber, asString } from './rowMappers.js';

/** Error thrown when creating or renaming a platform duplicates an existing name (case-insensitive). */
export class PlatformConflictError extends Error {
  constructor(message = 'A platform with that name already exists') {
    super(message);
    this.name = 'PlatformConflictError';
  }
}

/** Validates a new custom gig platform payload. */
export const newGigPlatformSchema: z.ZodType<NewGigPlatformInput> = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Platform name is required')
    .max(64, 'Platform name must be at most 64 characters'),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
});

/** Validates a partial update payload for an existing gig platform. */
export const updateGigPlatformSchema: z.ZodType<UpdateGigPlatformInput> = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Platform name is required')
      .max(64, 'Platform name must be at most 64 characters')
      .optional(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
    archived: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.sortOrder !== undefined ||
      data.archived !== undefined,
    'At least one platform field is required',
  );

/** Validates an atomic reorder payload containing unique platform IDs. */
export const reorderGigPlatformsSchema: z.ZodType<ReorderGigPlatformsInput> = z.object({
  orderedIds: z
    .array(z.string().trim().min(1))
    .min(1, 'At least one platform ID is required')
    .max(200, 'Too many platforms in reorder request')
    .refine(
      (ids) => new Set(ids).size === ids.length,
      'Duplicate platform IDs are not allowed',
    ),
});

function mapPlatformRow(row: Record<string, unknown>): GigPlatform {
  return {
    id: asString(row.id, 'id'),
    userId: asString(row.user_id, 'user_id'),
    name: asString(row.name, 'name'),
    sortOrder: Math.round(asNumber(row.sort_order, 'sort_order')),
    archivedAt: asNullableString(row.archived_at, 'archived_at'),
    createdAt: asString(row.created_at, 'created_at'),
    updatedAt: asString(row.updated_at, 'updated_at'),
  };
}

function seedDefaultPlatformsIfEmpty(db: DatabaseSync, userId: string): void {
  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM gig_platforms WHERE user_id = ?')
    .get(userId);
  const count = countRow ? asNumber(countRow.cnt, 'cnt') : 0;
  if (count > 0) return;

  const now = new Date().toISOString();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO gig_platforms (
      id, user_id, name, sort_order, archived_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, NULL, ?, ?)`,
  );

  for (let i = 0; i < DEFAULT_GIG_PLATFORMS.length; i += 1) {
    const name = DEFAULT_GIG_PLATFORMS[i];
    if (!name) continue;
    insert.run(crypto.randomUUID(), userId, name, i, now, now);
  }
}

function queryPlatforms(
  db: DatabaseSync,
  userId: string,
  includeArchived: boolean,
): GigPlatform[] {
  const archivedClause = includeArchived ? '' : ' AND archived_at IS NULL';
  const rows = db
    .prepare(
      `SELECT id, user_id, name, sort_order, archived_at, created_at, updated_at
       FROM gig_platforms
       WHERE user_id = ?${archivedClause}
       ORDER BY archived_at IS NOT NULL ASC, sort_order ASC, created_at ASC`,
    )
    .all(userId);
  return rows.map(mapPlatformRow);
}

/**
 * Lists gig platforms strictly scoped to `userId`.
 * Lazily seeds the 6 starter platforms atomically when the user has 0 rows.
 */
export function listPlatforms(
  db: DatabaseSync,
  userId: string,
  options: { readonly includeArchived?: boolean } = {},
): GigPlatform[] {
  return withTransaction(db, () => {
    seedDefaultPlatformsIfEmpty(db, userId);
    return queryPlatforms(db, userId, options.includeArchived === true);
  });
}

/** Returns a single gig platform owned by `userId`, or null if not found. */
export function getPlatformById(
  db: DatabaseSync,
  userId: string,
  platformId: string,
): GigPlatform | null {
  const row = db
    .prepare(
      `SELECT id, user_id, name, sort_order, archived_at, created_at, updated_at
       FROM gig_platforms
       WHERE id = ? AND user_id = ?`,
    )
    .get(platformId, userId);
  return row ? mapPlatformRow(row) : null;
}

/**
 * Creates a custom gig platform owned by `userId`.
 * Throws `PlatformConflictError` on case-insensitive duplicate name.
 */
export function createPlatform(
  db: DatabaseSync,
  userId: string,
  input: NewGigPlatformInput,
): GigPlatform {
  const parsed = newGigPlatformSchema.parse(input);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  return withTransaction(db, () => {
    seedDefaultPlatformsIfEmpty(db, userId);

    const dup = db
      .prepare('SELECT id FROM gig_platforms WHERE user_id = ? AND LOWER(name) = LOWER(?)')
      .get(userId, parsed.name);
    if (dup) {
      throw new PlatformConflictError();
    }

    const sortOrder =
      parsed.sortOrder !== undefined
        ? parsed.sortOrder
        : (() => {
            const maxRow = db
              .prepare(
                'SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM gig_platforms WHERE user_id = ?',
              )
              .get(userId);
            return (maxRow ? asNumber(maxRow.max_order, 'max_order') : -1) + 1;
          })();

    db.prepare(
      `INSERT INTO gig_platforms (
        id, user_id, name, sort_order, archived_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, NULL, ?, ?)`,
    ).run(id, userId, parsed.name, sortOrder, now, now);

    return {
      id,
      userId,
      name: parsed.name,
      sortOrder,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
  });
}

/**
 * Updates a gig platform owned by `userId`.
 * Never mutates historical `shifts` or `shift_splits` labels.
 */
export function updatePlatform(
  db: DatabaseSync,
  userId: string,
  platformId: string,
  input: UpdateGigPlatformInput,
): GigPlatform | null {
  const parsed = updateGigPlatformSchema.parse(input);
  const now = new Date().toISOString();

  return withTransaction<GigPlatform | null>(db, () => {
    const existing = getPlatformById(db, userId, platformId);
    if (!existing) return null;

    const nextName = parsed.name ?? existing.name;
    if (parsed.name !== undefined && nextName.toLowerCase() !== existing.name.toLowerCase()) {
      const dup = db
        .prepare(
          'SELECT id FROM gig_platforms WHERE user_id = ? AND LOWER(name) = LOWER(?) AND id != ?',
        )
        .get(userId, nextName, platformId);
      if (dup) {
        throw new PlatformConflictError();
      }
    }

    const nextSortOrder = parsed.sortOrder ?? existing.sortOrder;
    const nextArchivedAt =
      parsed.archived === undefined
        ? existing.archivedAt
        : parsed.archived
          ? (existing.archivedAt ?? now)
          : null;

    db.prepare(
      `UPDATE gig_platforms
       SET name = ?, sort_order = ?, archived_at = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(nextName, nextSortOrder, nextArchivedAt, now, platformId, userId);

    return {
      ...existing,
      name: nextName,
      sortOrder: nextSortOrder,
      archivedAt: nextArchivedAt,
      updatedAt: now,
    };
  });
}

/** Atomically reorders a user's platforms, appending any unmentioned owned IDs in prior order. */
export function reorderPlatforms(
  db: DatabaseSync,
  userId: string,
  input: ReorderGigPlatformsInput,
): GigPlatform[] {
  const parsed = reorderGigPlatformsSchema.parse(input);
  const now = new Date().toISOString();

  return withTransaction(db, () => {
    const existing = queryPlatforms(db, userId, true);
    const ownedMap = new Map(existing.map((p) => [p.id, p]));
    const assigned: string[] = [];
    const seen = new Set<string>();

    for (const id of parsed.orderedIds) {
      if (ownedMap.has(id) && !seen.has(id)) {
        assigned.push(id);
        seen.add(id);
      }
    }
    for (const p of existing) {
      if (!seen.has(p.id)) {
        assigned.push(p.id);
      }
    }

    const update = db.prepare(
      'UPDATE gig_platforms SET sort_order = ?, updated_at = ? WHERE id = ? AND user_id = ?',
    );
    for (let i = 0; i < assigned.length; i += 1) {
      const id = assigned[i];
      if (!id) continue;
      update.run(i, now, id, userId);
    }

    return queryPlatforms(db, userId, true);
  });
}

/** Deletes a gig platform picker entry scoped to `userId` (historical shifts stay intact). */
export function deletePlatform(
  db: DatabaseSync,
  userId: string,
  platformId: string,
): boolean {
  const result = db
    .prepare('DELETE FROM gig_platforms WHERE id = ? AND user_id = ?')
    .run(platformId, userId);
  return Number(result.changes) > 0;
}
