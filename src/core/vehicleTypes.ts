/** Persisted optional vehicle owned by a driver (zero-tap default when 0–1 vehicles exist). */
export interface Vehicle {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly isDefault: boolean;
  readonly archivedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Validated input for creating a new vehicle. */
export interface NewVehicleInput {
  readonly name: string;
  readonly isDefault?: boolean;
}

/** Validated partial update payload for an existing vehicle. */
export interface UpdateVehicleInput {
  readonly name?: string;
  readonly isDefault?: boolean;
  readonly archived?: boolean;
}
