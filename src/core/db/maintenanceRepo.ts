import crypto from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { z } from 'zod';
import { resolveEventOdometer } from '../maintenance.js';
import type {
  CompleteMaintenanceInput,
  CurrentOdometersSummary,
  MaintenanceEvent,
  NewMaintenanceEventInput,
  UpdateMaintenanceEventInput,
} from '../maintenanceTypes.js';
import { withTransaction } from './client.js';
import { asNullableNumber, asNullableString, asNumber, asString } from './rowMappers.js';
import { assertOwnedVehicleId } from './vehiclesRepo.js';

const ISO_DATE_SCHEMA = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format')
  .refine((value) => {
    const [yStr, mStr, dStr] = value.split('-');
    const year = Number(yStr);
    const month = Number(mStr);
    const day = Number(dStr);
    const dt = new Date(Date.UTC(year, month - 1, day));
    return (
      dt.getUTCFullYear() === year &&
      dt.getUTCMonth() === month - 1 &&
      dt.getUTCDate() === day
    );
  }, 'Date must be a valid calendar date');

/** Validates a new maintenance event payload. */
export const newMaintenanceEventSchema: z.ZodType<NewMaintenanceEventInput> = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Event name is required')
    .max(80, 'Event name must be at most 80 characters'),
  vehicleId: z.string().trim().min(1).nullable().optional(),
  odometerInterval: z
    .number()
    .finite()
    .gt(0, 'Odometer interval must be greater than 0')
    .max(1_000_000, 'Odometer interval is too large')
    .nullable()
    .optional(),
  monthInterval: z
    .number()
    .int('Month interval must be a whole number')
    .min(1, 'Month interval must be at least 1')
    .max(240, 'Month interval must be at most 240')
    .nullable()
    .optional(),
  lastServiceOdometer: z
    .number()
    .finite()
    .min(0, 'Last service odometer cannot be negative')
    .max(10_000_000, 'Last service odometer is too large')
    .nullable()
    .optional(),
  lastServiceDate: ISO_DATE_SCHEMA.nullable().optional(),
  notes: z.string().trim().max(500, 'Notes must be at most 500 characters').optional(),
});

/** Validates a partial update payload for an existing maintenance event. */
export const updateMaintenanceEventSchema: z.ZodType<UpdateMaintenanceEventInput> = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Event name is required')
      .max(80, 'Event name must be at most 80 characters')
      .optional(),
    vehicleId: z.string().trim().min(1).nullable().optional(),
    odometerInterval: z
      .number()
      .finite()
      .gt(0, 'Odometer interval must be greater than 0')
      .max(1_000_000, 'Odometer interval is too large')
      .nullable()
      .optional(),
    monthInterval: z
      .number()
      .int('Month interval must be a whole number')
      .min(1, 'Month interval must be at least 1')
      .max(240, 'Month interval must be at most 240')
      .nullable()
      .optional(),
    lastServiceOdometer: z
      .number()
      .finite()
      .min(0, 'Last service odometer cannot be negative')
      .max(10_000_000, 'Last service odometer is too large')
      .nullable()
      .optional(),
    lastServiceDate: ISO_DATE_SCHEMA.nullable().optional(),
    notes: z.string().trim().max(500, 'Notes must be at most 500 characters').optional(),
    archived: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.vehicleId !== undefined ||
      data.odometerInterval !== undefined ||
      data.monthInterval !== undefined ||
      data.lastServiceOdometer !== undefined ||
      data.lastServiceDate !== undefined ||
      data.notes !== undefined ||
      data.archived !== undefined,
    'At least one maintenance field is required',
  );

/** Validates a 1-tap Mark Done payload for a maintenance event. */
export const completeMaintenanceSchema: z.ZodType<CompleteMaintenanceInput> = z.object({
  serviceOdometer: z
    .number()
    .finite()
    .min(0, 'Service odometer cannot be negative')
    .max(10_000_000, 'Service odometer is too large')
    .nullable()
    .optional(),
  serviceDate: ISO_DATE_SCHEMA.optional(),
  notes: z.string().trim().max(500, 'Notes must be at most 500 characters').optional(),
});

function mapMaintenanceRow(row: Record<string, unknown>): MaintenanceEvent {
  const rawMonth = asNullableNumber(row.month_interval, 'month_interval');
  return {
    id: asString(row.id, 'id'),
    userId: asString(row.user_id, 'user_id'),
    vehicleId: asNullableString(row.vehicle_id, 'vehicle_id'),
    name: asString(row.name, 'name'),
    odometerInterval: asNullableNumber(row.odometer_interval, 'odometer_interval'),
    monthInterval: rawMonth === null ? null : Math.round(rawMonth),
    lastServiceOdometer: asNullableNumber(row.last_service_odometer, 'last_service_odometer'),
    lastServiceDate: asNullableString(row.last_service_date, 'last_service_date'),
    notes: asString(row.notes, 'notes'),
    archivedAt: asNullableString(row.archived_at, 'archived_at'),
    createdAt: asString(row.created_at, 'created_at'),
    updatedAt: asString(row.updated_at, 'updated_at'),
  };
}

/**
 * Derives the latest known odometer globally and per vehicle from completed shifts,
 * active shifts, and expenses strictly scoped to `userId`.
 */
export function getCurrentOdometersByVehicle(
  db: DatabaseSync,
  userId: string,
): CurrentOdometersSummary {
  const rows = db
    .prepare(
      `SELECT vehicle_id, MAX(odo) AS max_odo
       FROM (
         SELECT vehicle_id, end_odometer AS odo
           FROM shifts WHERE user_id = ?
         UNION ALL
         SELECT vehicle_id, start_odometer AS odo
           FROM active_shifts WHERE user_id = ? AND start_odometer IS NOT NULL
         UNION ALL
         SELECT vehicle_id, odometer AS odo
           FROM expenses WHERE user_id = ? AND odometer IS NOT NULL
       )
       GROUP BY vehicle_id`,
    )
    .all(userId, userId, userId);

  let globalMax: number | null = null;
  const byVehicleId: Record<string, number> = {};

  for (const row of rows) {
    const odo = asNumber(row.max_odo, 'max_odo');
    const vehicleId = asNullableString(row.vehicle_id, 'vehicle_id');
    if (globalMax === null || odo > globalMax) {
      globalMax = odo;
    }
    if (vehicleId !== null) {
      const prev = byVehicleId[vehicleId];
      if (prev === undefined || odo > prev) {
        byVehicleId[vehicleId] = odo;
      }
    }
  }

  return { globalMax, byVehicleId };
}

/** Lists maintenance events strictly scoped to `userId`. */
export function listMaintenanceEvents(
  db: DatabaseSync,
  userId: string,
  options: { readonly vehicleId?: string; readonly includeArchived?: boolean } = {},
): MaintenanceEvent[] {
  const clauses = ['user_id = ?'];
  const params: SQLInputValue[] = [userId];

  if (!options.includeArchived) {
    clauses.push('archived_at IS NULL');
  }
  const trimmedVehicleId = options.vehicleId?.trim();
  if (trimmedVehicleId) {
    clauses.push('vehicle_id = ?');
    params.push(trimmedVehicleId);
  }

  const rows = db
    .prepare(
      `SELECT id, user_id, vehicle_id, name, odometer_interval, month_interval,
              last_service_odometer, last_service_date, notes, archived_at,
              created_at, updated_at
       FROM maintenance_events
       WHERE ${clauses.join(' AND ')}
       ORDER BY archived_at IS NOT NULL ASC, created_at ASC`,
    )
    .all(...params);

  return rows.map(mapMaintenanceRow);
}

/** Returns a single maintenance event owned by `userId`, or null if not found. */
export function getMaintenanceEventById(
  db: DatabaseSync,
  userId: string,
  eventId: string,
): MaintenanceEvent | null {
  const row = db
    .prepare(
      `SELECT id, user_id, vehicle_id, name, odometer_interval, month_interval,
              last_service_odometer, last_service_date, notes, archived_at,
              created_at, updated_at
       FROM maintenance_events
       WHERE id = ? AND user_id = ?`,
    )
    .get(eventId, userId);
  return row ? mapMaintenanceRow(row) : null;
}

/** Creates a maintenance event scoped to `userId`, verifying optional `vehicleId` ownership. */
export function createMaintenanceEvent(
  db: DatabaseSync,
  userId: string,
  input: NewMaintenanceEventInput,
): MaintenanceEvent {
  const parsed = newMaintenanceEventSchema.parse(input);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  return withTransaction(db, () => {
    const ownedVehicleId = assertOwnedVehicleId(db, userId, parsed.vehicleId);

    db.prepare(
      `INSERT INTO maintenance_events (
        id, user_id, vehicle_id, name, odometer_interval, month_interval,
        last_service_odometer, last_service_date, notes, archived_at,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    ).run(
      id,
      userId,
      ownedVehicleId,
      parsed.name,
      parsed.odometerInterval ?? null,
      parsed.monthInterval ?? null,
      parsed.lastServiceOdometer ?? null,
      parsed.lastServiceDate ?? null,
      parsed.notes ?? '',
      now,
      now,
    );

    return {
      id,
      userId,
      vehicleId: ownedVehicleId,
      name: parsed.name,
      odometerInterval: parsed.odometerInterval ?? null,
      monthInterval: parsed.monthInterval ?? null,
      lastServiceOdometer: parsed.lastServiceOdometer ?? null,
      lastServiceDate: parsed.lastServiceDate ?? null,
      notes: parsed.notes ?? '',
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
  });
}

/** Updates a maintenance event owned by `userId`, verifying optional `vehicleId` ownership. */
export function updateMaintenanceEvent(
  db: DatabaseSync,
  userId: string,
  eventId: string,
  input: UpdateMaintenanceEventInput,
): MaintenanceEvent | null {
  const parsed = updateMaintenanceEventSchema.parse(input);
  const now = new Date().toISOString();

  return withTransaction<MaintenanceEvent | null>(db, () => {
    const existing = getMaintenanceEventById(db, userId, eventId);
    if (!existing) return null;

    const nextVehicleId =
      parsed.vehicleId !== undefined
        ? assertOwnedVehicleId(db, userId, parsed.vehicleId)
        : existing.vehicleId;
    const nextName = parsed.name ?? existing.name;
    const nextOdoInterval =
      parsed.odometerInterval !== undefined
        ? parsed.odometerInterval
        : existing.odometerInterval;
    const nextMonthInterval =
      parsed.monthInterval !== undefined ? parsed.monthInterval : existing.monthInterval;
    const nextLastOdo =
      parsed.lastServiceOdometer !== undefined
        ? parsed.lastServiceOdometer
        : existing.lastServiceOdometer;
    const nextLastDate =
      parsed.lastServiceDate !== undefined
        ? parsed.lastServiceDate
        : existing.lastServiceDate;
    const nextNotes = parsed.notes !== undefined ? parsed.notes : existing.notes;
    const nextArchivedAt =
      parsed.archived === undefined
        ? existing.archivedAt
        : parsed.archived
          ? (existing.archivedAt ?? now)
          : null;

    db.prepare(
      `UPDATE maintenance_events
       SET vehicle_id = ?, name = ?, odometer_interval = ?, month_interval = ?,
           last_service_odometer = ?, last_service_date = ?, notes = ?,
           archived_at = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(
      nextVehicleId,
      nextName,
      nextOdoInterval,
      nextMonthInterval,
      nextLastOdo,
      nextLastDate,
      nextNotes,
      nextArchivedAt,
      now,
      eventId,
      userId,
    );

    return {
      ...existing,
      vehicleId: nextVehicleId,
      name: nextName,
      odometerInterval: nextOdoInterval,
      monthInterval: nextMonthInterval,
      lastServiceOdometer: nextLastOdo,
      lastServiceDate: nextLastDate,
      notes: nextNotes,
      archivedAt: nextArchivedAt,
      updatedAt: now,
    };
  });
}

/** Marks a maintenance event done, defaulting baseline odometer to current derived reading and date to today. */
export function completeMaintenanceEvent(
  db: DatabaseSync,
  userId: string,
  eventId: string,
  input: CompleteMaintenanceInput,
  todayIsoDate: string,
): MaintenanceEvent | null {
  const parsed = completeMaintenanceSchema.parse(input);
  const now = new Date().toISOString();

  return withTransaction<MaintenanceEvent | null>(db, () => {
    const existing = getMaintenanceEventById(db, userId, eventId);
    if (!existing) return null;

    const nextOdo =
      parsed.serviceOdometer !== undefined
        ? parsed.serviceOdometer
        : resolveEventOdometer(
            existing.vehicleId,
            getCurrentOdometersByVehicle(db, userId),
          );
    const nextDate = parsed.serviceDate ?? todayIsoDate;
    const nextNotes = parsed.notes !== undefined ? parsed.notes : existing.notes;

    db.prepare(
      `UPDATE maintenance_events
       SET last_service_odometer = ?, last_service_date = ?, notes = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(nextOdo, nextDate, nextNotes, now, eventId, userId);

    return {
      ...existing,
      lastServiceOdometer: nextOdo,
      lastServiceDate: nextDate,
      notes: nextNotes,
      updatedAt: now,
    };
  });
}

/** Deletes a maintenance event strictly scoped to `userId`. */
export function deleteMaintenanceEvent(
  db: DatabaseSync,
  userId: string,
  eventId: string,
): boolean {
  const result = db
    .prepare('DELETE FROM maintenance_events WHERE id = ? AND user_id = ?')
    .run(eventId, userId);
  return Number(result.changes) > 0;
}
