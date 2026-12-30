import { type FormEvent, useEffect, useState } from 'react';
import {
  MAINTENANCE_PRESETS,
  type MaintenancePreset,
} from '../../core/maintenanceTypes.js';
import { resolveEventOdometer } from '../../core/maintenance.js';
import { api, ApiError } from '../api/client.js';
import type {
  CurrentOdometersSummary,
  MaintenanceEvent,
  Vehicle,
} from '../api/types.js';
import { todayIsoDate } from '../utils/format.js';
import { BottomSheet } from './BottomSheet.js';
import { CloseIcon } from './Icons.js';

interface MaintenanceSheetProps {
  readonly open: boolean;
  readonly event: MaintenanceEvent | null;
  readonly initialPreset?: MaintenancePreset | null;
  readonly vehicles: readonly Vehicle[];
  readonly currentOdometers: CurrentOdometersSummary;
  readonly onClose: () => void;
  readonly onSaved: (message: string) => void;
}

/** Bottom sheet for creating, editing, archiving, or deleting a maintenance event. */
export function MaintenanceSheet({
  open,
  event,
  initialPreset = null,
  vehicles,
  currentOdometers,
  onClose,
  onSaved,
}: MaintenanceSheetProps) {
  const [name, setName] = useState('');
  const [vehicleId, setVehicleId] = useState<string>('');
  const [odoInterval, setOdoInterval] = useState('');
  const [monthInterval, setMonthInterval] = useState('');
  const [lastOdo, setLastOdo] = useState('');
  const [lastDate, setLastDate] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeVehicles = vehicles.filter((v) => v.archivedAt === null);
  const linkedArchivedVehicle =
    event?.vehicleId && !activeVehicles.some((v) => v.id === event.vehicleId)
      ? (vehicles.find((v) => v.id === event.vehicleId) ?? null)
      : null;

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (event) {
      setName(event.name);
      setVehicleId(event.vehicleId ?? '');
      setOdoInterval(event.odometerInterval !== null ? String(event.odometerInterval) : '');
      setMonthInterval(event.monthInterval !== null ? String(event.monthInterval) : '');
      setLastOdo(event.lastServiceOdometer !== null ? String(event.lastServiceOdometer) : '');
      setLastDate(event.lastServiceDate ?? '');
      setNotes(event.notes);
    } else if (initialPreset) {
      setName(initialPreset.name);
      setVehicleId(activeVehicles.length === 1 ? (activeVehicles[0]?.id ?? '') : '');
      setOdoInterval(
        initialPreset.odometerInterval !== null ? String(initialPreset.odometerInterval) : '',
      );
      setMonthInterval(
        initialPreset.monthInterval !== null ? String(initialPreset.monthInterval) : '',
      );
      setLastOdo('');
      setLastDate(todayIsoDate());
      setNotes('');
    } else {
      setName('');
      setVehicleId(activeVehicles.length === 1 ? (activeVehicles[0]?.id ?? '') : '');
      setOdoInterval('');
      setMonthInterval('');
      setLastOdo('');
      setLastDate(todayIsoDate());
      setNotes('');
    }
  }, [open, event, initialPreset]);

  const currentOdo = resolveEventOdometer(vehicleId || null, currentOdometers);

  function parseOptionalPositive(raw: string): number | null | 'invalid' {
    const t = raw.trim();
    if (!t) return null;
    const n = Number(t);
    return Number.isFinite(n) && n > 0 ? n : 'invalid';
  }

  function parseOptionalNonNeg(raw: string): number | null | 'invalid' {
    const t = raw.trim();
    if (!t) return null;
    const n = Number(t);
    return Number.isFinite(n) && n >= 0 ? n : 'invalid';
  }

  function parseOptionalMonths(raw: string): number | null | 'invalid' {
    const t = raw.trim();
    if (!t) return null;
    const n = Number(t);
    return Number.isInteger(n) && n >= 1 && n <= 240 ? n : 'invalid';
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const trimmedName = name.trim();
    if (!trimmedName) return setError('Enter an event name.');

    const parsedOdoInt = parseOptionalPositive(odoInterval);
    if (parsedOdoInt === 'invalid') return setError('Odometer interval must be a positive number.');
    const parsedMonthInt = parseOptionalMonths(monthInterval);
    if (parsedMonthInt === 'invalid') return setError('Month interval must be a whole number (1–240).');
    const parsedLastOdo = parseOptionalNonNeg(lastOdo);
    if (parsedLastOdo === 'invalid') return setError('Last service odometer must be 0 or greater.');

    setBusy(true);
    const payload = {
      name: trimmedName,
      vehicleId: vehicleId || null,
      odometerInterval: parsedOdoInt,
      monthInterval: parsedMonthInt,
      lastServiceOdometer: parsedLastOdo,
      lastServiceDate: lastDate.trim() || null,
      notes: notes.trim(),
    };

    try {
      if (event) {
        await api.updateMaintenance(event.id, payload);
        onSaved(`Updated ${trimmedName}.`);
      } else {
        await api.createMaintenance(payload);
        onSaved(`Added ${trimmedName}.`);
      }
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save maintenance event.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!event) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteMaintenance(event.id);
      onSaved(`Removed ${event.name}.`);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not remove event.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet
      open={open}
      titleId="maint-sheet-title"
      onClose={onClose}
      header={
        <>
          <h2 id="maint-sheet-title">{event ? 'Edit Maintenance' : 'Add Maintenance'}</h2>
          <button type="button" className="btn-ghost" aria-label="Close maintenance sheet" onClick={onClose}>
            <CloseIcon />
          </button>
        </>
      }
    >
      {!event && (
        <div>
          <p className="row-sub" style={{ margin: '0 0 6px' }}>Quick Presets</p>
          <div className="maint-presets">
            {MAINTENANCE_PRESETS.map((preset) => (
              <button
                key={preset.name}
                type="button"
                className="chip"
                onClick={() => {
                  setName(preset.name);
                  setOdoInterval(preset.odometerInterval !== null ? String(preset.odometerInterval) : '');
                  setMonthInterval(preset.monthInterval !== null ? String(preset.monthInterval) : '');
                }}
              >
                {preset.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {error && <div className="error-banner" role="alert">{error}</div>}

      <form className="form-stack" onSubmit={(e) => void handleSubmit(e)}>
        <div className="field">
          <label htmlFor="maint-name">Event Name</label>
          <input
            id="maint-name"
            type="text"
            maxLength={80}
            required
            placeholder="e.g. Oil Change"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        {(activeVehicles.length >= 1 || linkedArchivedVehicle !== null) && (
          <div className="field">
            <label htmlFor="maint-vehicle">Vehicle</label>
            <select
              id="maint-vehicle"
              value={vehicleId}
              onChange={(e) => setVehicleId(e.target.value)}
            >
              <option value="">All vehicles</option>
              {activeVehicles.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
              {linkedArchivedVehicle && (
                <option value={linkedArchivedVehicle.id}>
                  {linkedArchivedVehicle.name} (Archived)
                </option>
              )}
            </select>
          </div>
        )}

        <div className="form-row-2">
          <div className="field">
            <label htmlFor="maint-odo-interval">Every (mi)</label>
            <input
              id="maint-odo-interval"
              type="text"
              inputMode="decimal"
              placeholder="e.g. 5000"
              value={odoInterval}
              onChange={(e) => setOdoInterval(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="maint-month-interval">Every (months)</label>
            <input
              id="maint-month-interval"
              type="text"
              inputMode="numeric"
              placeholder="e.g. 6"
              value={monthInterval}
              onChange={(e) => setMonthInterval(e.target.value)}
            />
          </div>
        </div>

        <div className="form-row-2">
          <div className="field">
            <label htmlFor="maint-last-odo">Last Service Odo</label>
            <input
              id="maint-last-odo"
              type="text"
              inputMode="decimal"
              placeholder={currentOdo !== null ? String(currentOdo) : 'Optional'}
              value={lastOdo}
              onChange={(e) => setLastOdo(e.target.value)}
            />
            {currentOdo !== null && (
              <button
                type="button"
                className="btn-ghost"
                style={{ alignSelf: 'flex-start', padding: '2px 0', fontSize: '0.78rem' }}
                onClick={() => setLastOdo(String(currentOdo))}
              >
                Use current ({currentOdo.toLocaleString('en-US')} mi)
              </button>
            )}
          </div>
          <div className="field">
            <label htmlFor="maint-last-date">Last Service Date</label>
            <input
              id="maint-last-date"
              type="date"
              value={lastDate}
              onChange={(e) => setLastDate(e.target.value)}
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor="maint-notes">Notes (Optional)</label>
          <input
            id="maint-notes"
            type="text"
            maxLength={500}
            placeholder="0W-20 synthetic, shop name…"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <div className="inline-actions">
          <button type="submit" className="btn-primary" style={{ flex: 1 }} disabled={busy}>
            {busy ? 'Saving…' : event ? 'Save Changes' : 'Save Event'}
          </button>
          {event && (
            <button type="button" className="btn-danger" disabled={busy} onClick={() => void handleDelete()}>
              Delete
            </button>
          )}
        </div>
      </form>
    </BottomSheet>
  );
}
