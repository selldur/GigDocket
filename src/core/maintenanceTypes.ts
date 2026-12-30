/** Urgency classification for a vehicle maintenance reminder. */
export type MaintenanceUrgency = 'overdue' | 'due_soon' | 'ok' | 'unconfigured';

/** Persisted maintenance event schedule scoped to a user and optional vehicle. */
export interface MaintenanceEvent {
  readonly id: string;
  readonly userId: string;
  readonly vehicleId: string | null;
  readonly name: string;
  readonly odometerInterval: number | null;
  readonly monthInterval: number | null;
  readonly lastServiceOdometer: number | null;
  readonly lastServiceDate: string | null;
  readonly notes: string;
  readonly archivedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Validated input for creating a new maintenance event. */
export interface NewMaintenanceEventInput {
  readonly name: string;
  readonly vehicleId?: string | null;
  readonly odometerInterval?: number | null;
  readonly monthInterval?: number | null;
  readonly lastServiceOdometer?: number | null;
  readonly lastServiceDate?: string | null;
  readonly notes?: string;
}

/** Validated partial update payload for an existing maintenance event. */
export interface UpdateMaintenanceEventInput {
  readonly name?: string;
  readonly vehicleId?: string | null;
  readonly odometerInterval?: number | null;
  readonly monthInterval?: number | null;
  readonly lastServiceOdometer?: number | null;
  readonly lastServiceDate?: string | null;
  readonly notes?: string;
  readonly archived?: boolean;
}

/** Validated input for 1-tap Mark Done completion of a maintenance event. */
export interface CompleteMaintenanceInput {
  readonly serviceOdometer?: number | null;
  readonly serviceDate?: string;
  readonly notes?: string;
}

/** Computed due-status snapshot for a single maintenance event. */
export interface MaintenanceStatus {
  readonly eventId: string;
  readonly urgency: MaintenanceUrgency;
  readonly currentOdometer: number | null;
  readonly nextDueOdometer: number | null;
  readonly milesRemaining: number | null;
  readonly nextDueDate: string | null;
  readonly daysRemaining: number | null;
  readonly summaryText: string;
}

/** Latest known odometer readings derived from shifts, active shifts, and expenses. */
export interface CurrentOdometersSummary {
  readonly globalMax: number | null;
  readonly byVehicleId: Readonly<Record<string, number>>;
}

/** Starter quick-add preset for common vehicle maintenance schedules. */
export interface MaintenancePreset {
  readonly name: string;
  readonly odometerInterval: number | null;
  readonly monthInterval: number | null;
}

/** Built-in starter presets offered in the maintenance add sheet and empty state. */
export const MAINTENANCE_PRESETS: readonly MaintenancePreset[] = [
  { name: 'Oil Change', odometerInterval: 5000, monthInterval: 6 },
  { name: 'Tire Rotation', odometerInterval: 7500, monthInterval: 6 },
  { name: 'Brake Inspection', odometerInterval: 20000, monthInterval: 12 },
  { name: 'Air Filter', odometerInterval: 15000, monthInterval: 12 },
  { name: 'Wiper Blades', odometerInterval: null, monthInterval: 12 },
];
