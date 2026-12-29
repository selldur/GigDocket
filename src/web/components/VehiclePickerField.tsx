import type { Vehicle } from '../../core/vehicleTypes.js';

interface VehiclePickerFieldProps {
  readonly id?: string;
  readonly label?: string;
  readonly vehicles: readonly Vehicle[];
  readonly value: string | null;
  readonly onChange: (vehicleId: string | null) => void;
  readonly allowNone?: boolean;
  readonly disabled?: boolean;
}

/**
 * Optional vehicle selector for shift and expense forms.
 * Renders nothing when fewer than 2 active vehicles exist (zero-tap default).
 */
export function VehiclePickerField({
  id = 'vehicle-picker',
  label = 'Vehicle',
  vehicles,
  value,
  onChange,
  allowNone = false,
  disabled = false,
}: VehiclePickerFieldProps) {
  const activeVehicles = vehicles.filter((v) => v.archivedAt === null);
  if (activeVehicles.length < 2) {
    return null;
  }

  const defaultVehicle = activeVehicles.find((v) => v.isDefault) ?? activeVehicles[0];
  const selectValue = value ?? (allowNone ? '' : (defaultVehicle?.id ?? ''));

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={selectValue}
        disabled={disabled}
        onChange={(e) => {
          const next = e.target.value;
          onChange(next.length > 0 ? next : null);
        }}
      >
        {allowNone && <option value="">None / Unassigned</option>}
        {activeVehicles.map((vehicle) => (
          <option key={vehicle.id} value={vehicle.id}>
            {vehicle.name}
            {vehicle.isDefault ? ' (Default)' : ''}
          </option>
        ))}
      </select>
    </div>
  );
}
