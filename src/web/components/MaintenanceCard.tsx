import { useMemo, useState } from 'react';
import {
  MAINTENANCE_PRESETS,
  type MaintenancePreset,
  type MaintenanceUrgency,
} from '../../core/maintenanceTypes.js';
import { api, ApiError } from '../api/client.js';
import type {
  CurrentOdometersSummary,
  MaintenanceEvent,
  MaintenanceStatus,
  Vehicle,
} from '../api/types.js';
import { MaintenanceSheet } from './MaintenanceSheet.js';

const URGENCY_RANK: Readonly<Record<MaintenanceUrgency, number>> = {
  overdue: 0,
  due_soon: 1,
  ok: 2,
  unconfigured: 3,
};

const URGENCY_BADGE: Readonly<
  Record<MaintenanceUrgency, { readonly className: string; readonly label: string }>
> = {
  overdue: { className: 'overdue', label: '! Overdue' },
  due_soon: { className: 'due-soon', label: '◷ Due Soon' },
  ok: { className: 'ok', label: '✓ OK' },
  unconfigured: { className: 'unconfigured', label: '○ Setup' },
};

interface MaintenanceCardProps {
  readonly events: readonly MaintenanceEvent[];
  readonly statuses: readonly MaintenanceStatus[];
  readonly vehicles: readonly Vehicle[];
  readonly currentOdometers: CurrentOdometersSummary;
  readonly onChanged: (message: string) => void;
}

/** Calm maintenance schedule card with urgency sorting, color-blind safe badges, and 1-tap Mark Done. */
export function MaintenanceCard({
  events,
  statuses,
  vehicles,
  currentOdometers,
  onChanged,
}: MaintenanceCardProps) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<MaintenanceEvent | null>(null);
  const [initialPreset, setInitialPreset] = useState<MaintenancePreset | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const statusById = useMemo(() => {
    const map = new Map<string, MaintenanceStatus>();
    for (const s of statuses) map.set(s.eventId, s);
    return map;
  }, [statuses]);

  const vehicleNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const v of vehicles) map.set(v.id, v.name);
    return map;
  }, [vehicles]);

  const sortedEvents = useMemo(() => {
    return [...events].sort((a, b) => {
      const sa = statusById.get(a.id)?.urgency ?? 'unconfigured';
      const sb = statusById.get(b.id)?.urgency ?? 'unconfigured';
      return URGENCY_RANK[sa] - URGENCY_RANK[sb];
    });
  }, [events, statusById]);

  async function handleMarkDone(event: MaintenanceEvent) {
    setBusyId(event.id);
    try {
      await api.completeMaintenance(event.id, {});
      onChanged(`Marked ${event.name} done.`);
    } catch (err) {
      onChanged(err instanceof ApiError ? err.message : 'Could not mark event done.');
    } finally {
      setBusyId(null);
    }
  }

  function openAdd(preset: MaintenancePreset | null = null) {
    setEditingEvent(null);
    setInitialPreset(preset);
    setSheetOpen(true);
  }

  function openEdit(event: MaintenanceEvent) {
    setInitialPreset(null);
    setEditingEvent(event);
    setSheetOpen(true);
  }

  return (
    <section className="surface">
      <div className="maint-card-head">
        <div>
          <h2 className="section-title" style={{ margin: 0 }}>
            Maintenance Reminders
          </h2>
          <p className="row-sub" style={{ margin: '2px 0 0' }}>
            {currentOdometers.globalMax !== null
              ? `Latest odo ${currentOdometers.globalMax.toLocaleString('en-US')} mi`
              : 'Track oil, tires, brakes, and service intervals'}
          </p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => openAdd(null)}>
          + Add
        </button>
      </div>

      {sortedEvents.length === 0 ? (
        <div>
          <p className="row-sub" style={{ margin: 0 }}>
            No maintenance schedules yet. Tap a preset to start tracking:
          </p>
          <div className="maint-presets">
            {MAINTENANCE_PRESETS.slice(0, 4).map((preset) => (
              <button
                key={preset.name}
                type="button"
                className="chip"
                onClick={() => openAdd(preset)}
              >
                + {preset.name}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="maint-list">
          {sortedEvents.map((event) => {
            const status = statusById.get(event.id);
            const urgency: MaintenanceUrgency = status?.urgency ?? 'unconfigured';
            const badge = URGENCY_BADGE[urgency];
            const vehName = event.vehicleId ? vehicleNames.get(event.vehicleId) : null;
            const intervalParts: string[] = [];
            if (event.odometerInterval !== null) {
              intervalParts.push(`${event.odometerInterval.toLocaleString('en-US')} mi`);
            }
            if (event.monthInterval !== null) {
              intervalParts.push(`${event.monthInterval} mo`);
            }

            return (
              <div key={event.id} className="maint-row">
                <div className="maint-row-main">
                  <div className="maint-row-title">
                    <span>{event.name}</span>
                    <span className={`maint-badge ${badge.className}`}>{badge.label}</span>
                  </div>
                  <div className="row-sub tabular">
                    {status?.summaryText ?? 'Set interval to track'}
                    {intervalParts.length > 0 ? ` · Every ${intervalParts.join(' / ')}` : ''}
                    {vehName ? ` · ${vehName}` : ''}
                  </div>
                </div>
                <div className="maint-row-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={busyId === event.id}
                    onClick={() => void handleMarkDone(event)}
                  >
                    {busyId === event.id ? 'Saving…' : 'Mark Done'}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => openEdit(event)}
                  >
                    Edit
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <MaintenanceSheet
        open={sheetOpen}
        event={editingEvent}
        initialPreset={initialPreset}
        vehicles={vehicles}
        currentOdometers={currentOdometers}
        onClose={() => setSheetOpen(false)}
        onSaved={onChanged}
      />
    </section>
  );
}
