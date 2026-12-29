import { type FormEvent, useState } from 'react';
import type {
  NewVehicleInput,
  UpdateVehicleInput,
  Vehicle,
} from '../../core/vehicleTypes.js';

interface VehiclesSectionProps {
  readonly vehicles: readonly Vehicle[];
  readonly loading?: boolean;
  readonly onCreate: (input: NewVehicleInput) => Promise<void>;
  readonly onUpdate: (vehicleId: string, input: UpdateVehicleInput) => Promise<void>;
  readonly onDelete: (vehicleId: string) => Promise<void>;
  readonly onToast?: (message: string) => void;
}

/**
 * Optional multi-vehicle management section for `AccountSheet.tsx`.
 * Shows active vehicles, an inline add form, Set Default, and Archive/Remove actions.
 */
export function VehiclesSection({
  vehicles,
  loading = false,
  onCreate,
  onUpdate,
  onDelete,
  onToast,
}: VehiclesSectionProps) {
  const [name, setName] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeVehicles = vehicles.filter((v) => v.archivedAt === null);

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Enter a vehicle name.');
      return;
    }

    setError(null);
    setAdding(true);
    try {
      await onCreate({ name: trimmed });
      setName('');
      onToast?.(`Added ${trimmed}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add vehicle.');
    } finally {
      setAdding(false);
    }
  }

  async function handleSetDefault(vehicle: Vehicle) {
    setError(null);
    setBusyId(vehicle.id);
    try {
      await onUpdate(vehicle.id, { isDefault: true });
      onToast?.(`${vehicle.name} set as default.`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not update default vehicle.',
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleArchive(vehicle: Vehicle) {
    setError(null);
    setBusyId(vehicle.id);
    try {
      await onUpdate(vehicle.id, { archived: true });
      onToast?.(`Archived ${vehicle.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not archive vehicle.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(vehicle: Vehicle) {
    setError(null);
    setBusyId(vehicle.id);
    try {
      await onDelete(vehicle.id);
      onToast?.(`Removed ${vehicle.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove vehicle.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="account-section">
      <div>
        <h3 className="section-title" style={{ margin: 0 }}>
          Vehicles
        </h3>
        <p className="row-sub" style={{ margin: '2px 0 0' }}>
          Optional. Leave empty or keep one vehicle for zero-tap logging; add a
          second car to pick per shift and isolate MPG tracking.
        </p>
      </div>

      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}

      {loading ? (
        <p className="row-sub" style={{ margin: 0 }}>
          Loading vehicles…
        </p>
      ) : activeVehicles.length === 0 ? (
        <p className="row-sub" style={{ margin: 0 }}>
          No vehicles added yet.
        </p>
      ) : (
        <div className="form-stack">
          {activeVehicles.map((vehicle) => {
            const isBusy = busyId === vehicle.id;
            return (
              <div key={vehicle.id} className="account-row-head">
                <div>
                  <span style={{ fontWeight: 600 }}>{vehicle.name}</span>
                  {vehicle.isDefault && (
                    <span className="role-badge" style={{ marginLeft: 8 }}>
                      Default
                    </span>
                  )}
                </div>
                <div className="inline-actions">
                  {!vehicle.isDefault && (
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={isBusy}
                      onClick={() => void handleSetDefault(vehicle)}
                    >
                      Set Default
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={isBusy}
                    onClick={() => void handleArchive(vehicle)}
                  >
                    Archive
                  </button>
                  <button
                    type="button"
                    className="btn-danger"
                    disabled={isBusy}
                    onClick={() => void handleDelete(vehicle)}
                  >
                    Remove
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <form className="form-stack" onSubmit={(e) => void handleAdd(e)}>
        <div className="field">
          <label htmlFor="new-vehicle-name">Add Vehicle</label>
          <div className="inline-actions">
            <input
              id="new-vehicle-name"
              type="text"
              maxLength={64}
              placeholder="e.g., 2019 Civic"
              value={name}
              disabled={adding}
              onChange={(e) => setName(e.target.value)}
            />
            <button
              type="submit"
              className="btn-primary"
              disabled={adding || name.trim().length === 0}
            >
              {adding ? 'Adding…' : 'Add'}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
