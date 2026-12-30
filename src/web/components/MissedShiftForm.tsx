import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api/client.js';
import type { GigPlatform, NewShiftPayload, Vehicle } from '../api/types.js';
import {
  clearDraft,
  loadDraft,
  saveDraft,
  type DraftCheckpoint,
} from '../utils/draftCheckpoint.js';
import {
  buildShiftTimestamps,
  formatDuration,
  formatMiles,
  parseStopsInput,
  todayIsoDate,
} from '../utils/format.js';
import {
  defaultOfflineQueueStorage,
  generateOfflineId,
  isNetworkError,
} from '../utils/offlineQueue.js';
import { DraftResumeBanner } from './DraftResumeBanner.js';
import {
  ShiftSplitsEditor,
  validateShiftPayInput,
  type SplitLegDraft,
} from './ShiftSplitsEditor.js';
import { VehiclePickerField } from './VehiclePickerField.js';

const MISSED_DRAFT_SCOPE = 'shift_missed';

interface ShiftMissedDraft {
  readonly startOdo: string;
  readonly endOdo: string;
  readonly platform: string;
  readonly gross: string;
  readonly tips: string;
  readonly stops: string;
  readonly splitRows?: readonly SplitLegDraft[];
  readonly shiftDate: string;
  readonly dateTouched: boolean;
  readonly startTime: string;
  readonly endTime: string;
  readonly notes: string;
}

interface MissedShiftFormProps {
  readonly userId: string;
  readonly vehicles: readonly Vehicle[];
  readonly platforms: readonly GigPlatform[];
  readonly onSaved: () => void;
  readonly onChanged: (message: string) => void;
  readonly onQueuedOffline: (message: string) => Promise<void>;
}

/** Form for logging a past/missed shift with draft checkpoints and offline queueing. */
export function MissedShiftForm({
  userId,
  vehicles,
  platforms,
  onSaved,
  onChanged,
  onQueuedOffline,
}: MissedShiftFormProps) {
  // Domain invariant: Start & End odometer ALWAYS start blank and reset blank.
  const [startOdo, setStartOdo] = useState('');
  const [endOdo, setEndOdo] = useState('');
  const [platform, setPlatform] = useState('Uber');
  const [gross, setGross] = useState('');
  const [tips, setTips] = useState('');
  const [stops, setStops] = useState('');
  const [splitRows, setSplitRows] = useState<SplitLegDraft[]>([]);
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [shiftDate, setShiftDate] = useState(todayIsoDate);
  const [dateTouched, setDateTouched] = useState(false);
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [hasUserEdited, setHasUserEdited] = useState(false);
  const [draft, setDraft] = useState<DraftCheckpoint<ShiftMissedDraft> | null>(null);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !dateTouched) {
        setShiftDate(todayIsoDate());
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [dateTouched]);

  useEffect(() => {
    setHasUserEdited(false);
    setDraft(loadDraft<ShiftMissedDraft>(userId, MISSED_DRAFT_SCOPE));
  }, [userId]);

  useEffect(() => {
    if (!hasUserEdited) return;
    const dirty =
      startOdo.trim() !== '' ||
      endOdo.trim() !== '' ||
      gross.trim() !== '' ||
      tips.trim() !== '' ||
      stops.trim() !== '' ||
      splitRows.length >= 2 ||
      startTime.trim() !== '' ||
      endTime.trim() !== '' ||
      notes.trim() !== '' ||
      dateTouched ||
      platform !== 'Uber';
    if (dirty) {
      saveDraft<ShiftMissedDraft>(userId, MISSED_DRAFT_SCOPE, {
        startOdo, endOdo, platform, gross, tips, stops, splitRows, shiftDate, dateTouched, startTime, endTime, notes,
      });
    } else {
      clearDraft(userId, MISSED_DRAFT_SCOPE);
    }
  }, [userId, hasUserEdited, startOdo, endOdo, platform, gross, tips, stops, splitRows, shiftDate, dateTouched, startTime, endTime, notes]);

  const parsedStart = startOdo.trim() === '' ? null : Number(startOdo);
  const parsedEnd = endOdo.trim() === '' ? null : Number(endOdo);
  const odoDelta =
    parsedStart !== null && parsedEnd !== null && Number.isFinite(parsedStart) && Number.isFinite(parsedEnd)
      ? parsedEnd - parsedStart
      : null;
  const timestamps =
    startTime.trim() !== '' && endTime.trim() !== ''
      ? buildShiftTimestamps(shiftDate, startTime, endTime)
      : null;

  function resetForm() {
    clearDraft(userId, MISSED_DRAFT_SCOPE);
    setDraft(null);
    setHasUserEdited(false);
    setStartOdo('');
    setEndOdo('');
    setGross('');
    setTips('');
    setStops('');
    setSplitRows([]);
    setStartTime('');
    setEndTime('');
    setNotes('');
  }

  function handleResumeDraft() {
    if (!draft) return;
    const d = draft.data;
    setStartOdo(typeof d.startOdo === 'string' ? d.startOdo : '');
    setEndOdo(typeof d.endOdo === 'string' ? d.endOdo : '');
    setPlatform(typeof d.platform === 'string' && d.platform !== '' ? d.platform : 'Uber');
    setGross(typeof d.gross === 'string' ? d.gross : '');
    setTips(typeof d.tips === 'string' ? d.tips : '');
    setStops(typeof d.stops === 'string' ? d.stops : '');
    setSplitRows(Array.isArray(d.splitRows) ? [...d.splitRows] : []);
    if (typeof d.shiftDate === 'string' && d.shiftDate !== '') setShiftDate(d.shiftDate);
    setDateTouched(Boolean(d.dateTouched));
    setStartTime(typeof d.startTime === 'string' ? d.startTime : '');
    setEndTime(typeof d.endTime === 'string' ? d.endTime : '');
    setNotes(typeof d.notes === 'string' ? d.notes : '');
    setDraft(null);
    setHasUserEdited(true);
  }

  async function queueOffline(payload: NewShiftPayload) {
    await defaultOfflineQueueStorage.put({
      id: generateOfflineId('offline-shift-'),
      userId,
      createdAt: Date.now(),
      kind: 'create_shift',
      payload,
      lastError: null,
    });
    resetForm();
    await onQueuedOffline('Shift queued offline — will sync when online.');
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (parsedStart === null || parsedEnd === null || !Number.isFinite(parsedStart) || !Number.isFinite(parsedEnd)) {
      return setFormError('Enter both start and end odometer readings.');
    }
    if (parsedEnd <= parsedStart) return setFormError('End odometer must be greater than start odometer.');
    const pay = validateShiftPayInput(platform, gross, tips, splitRows);
    if (!pay.ok) return setFormError(pay.error);
    const stopsCount = parseStopsInput(stops);
    if (stopsCount === 'invalid') return setFormError('Enter a valid whole number of stops (0–10,000) or leave it blank.');
    const hasStart = startTime.trim() !== '';
    const hasEnd = endTime.trim() !== '';
    if (hasStart !== hasEnd) return setFormError('Enter both start and end time, or leave both blank.');
    if (hasStart && hasEnd && !timestamps) return setFormError('Enter a valid date, start time, and end time.');

    setSaving(true);
    const activeVehicles = vehicles.filter((v) => v.archivedAt === null);
    const chosenVehicleId =
      activeVehicles.length >= 2
        ? (vehicleId ?? (activeVehicles.find((v) => v.isDefault) ?? activeVehicles[0])?.id ?? null)
        : null;
    const payload: NewShiftPayload = {
      shiftDate,
      platform: pay.platform,
      startOdometer: parsedStart,
      endOdometer: parsedEnd,
      grossCents: pay.grossCents,
      tipsCents: pay.tipsCents,
      ...(stopsCount !== null ? { stopsCount } : {}),
      ...(pay.splits ? { splits: pay.splits } : {}),
      ...(chosenVehicleId ? { vehicleId: chosenVehicleId } : {}),
      notes: notes.trim() || undefined,
      ...(timestamps ? { startedAt: timestamps.startedAt, endedAt: timestamps.endedAt } : {}),
    };

    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await queueOffline(payload);
        return;
      }
      await api.createShift(payload);
      resetForm();
      onSaved();
      onChanged('Shift saved.');
    } catch (err) {
      if (isNetworkError(err)) {
        await queueOffline(payload);
        return;
      }
      setFormError(err instanceof ApiError ? err.message : 'Could not save shift.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="surface">
      <h2 className="section-title">Log Missed Shift</h2>
      <form className="form-stack" onSubmit={handleSubmit}>
        {formError && <div className="error-banner" role="alert">{formError}</div>}
        {draft && !hasUserEdited && (
          <DraftResumeBanner
            savedAt={draft.savedAt}
            onResume={handleResumeDraft}
            onDiscard={() => { clearDraft(userId, MISSED_DRAFT_SCOPE); setDraft(null); }}
          />
        )}
        <div className="form-row-2">
          <div className="field">
            <label htmlFor="shift-start-odo">Start Odometer</label>
            <input id="shift-start-odo" type="text" inputMode="decimal" autoComplete="off" required placeholder="e.g. 42100.5" value={startOdo} onChange={(e) => { setHasUserEdited(true); setStartOdo(e.target.value); }} />
          </div>
          <div className="field">
            <label htmlFor="shift-end-odo">End Odometer</label>
            <input id="shift-end-odo" type="text" inputMode="decimal" autoComplete="off" required placeholder="e.g. 42148.2" value={endOdo} onChange={(e) => { setHasUserEdited(true); setEndOdo(e.target.value); }} />
          </div>
        </div>
        {odoDelta !== null && (
          <div className={`distance-hint tabular ${odoDelta <= 0 ? 'error' : ''}`} aria-live="polite">
            <span>Shift Distance</span>
            <span>{odoDelta <= 0 ? 'End must exceed start' : `${formatMiles(odoDelta)} mi`}</span>
          </div>
        )}
        <ShiftSplitsEditor
          idPrefix="shift"
          platform={platform}
          gross={gross}
          tips={tips}
          splitRows={splitRows}
          platforms={platforms}
          onPlatformChange={(v) => { setHasUserEdited(true); setPlatform(v); }}
          onGrossChange={(v) => { setHasUserEdited(true); setGross(v); }}
          onTipsChange={(v) => { setHasUserEdited(true); setTips(v); }}
          onSplitRowsChange={(rows) => { setHasUserEdited(true); setSplitRows(rows); }}
        />
        <div className="form-row-2">
          <div className="field">
            <label htmlFor="shift-date">Date</label>
            <input id="shift-date" type="date" required value={shiftDate} onChange={(e) => { setHasUserEdited(true); setDateTouched(true); setShiftDate(e.target.value); }} />
          </div>
          <div className="field">
            <label htmlFor="shift-stops">Stops (Optional)</label>
            <input id="shift-stops" type="text" inputMode="numeric" autoComplete="off" placeholder="e.g. 14" value={stops} onChange={(e) => { setHasUserEdited(true); setStops(e.target.value); }} />
          </div>
        </div>
        <div className="form-row-2">
          <div className="field">
            <label htmlFor="shift-start-time">Start Time</label>
            <input id="shift-start-time" type="time" value={startTime} onChange={(e) => { setHasUserEdited(true); setStartTime(e.target.value); }} />
          </div>
          <div className="field">
            <label htmlFor="shift-end-time">End Time</label>
            <input id="shift-end-time" type="time" value={endTime} onChange={(e) => { setHasUserEdited(true); setEndTime(e.target.value); }} />
          </div>
        </div>
        {timestamps && (
          <div className="distance-hint tabular" aria-live="polite">
            <span>Duration{timestamps.overnight ? ' (Overnight)' : ''}</span>
            <span>{formatDuration(timestamps.durationMinutes)}</span>
          </div>
        )}
        <VehiclePickerField id="shift-vehicle" vehicles={vehicles} value={vehicleId} onChange={setVehicleId} />
        <div className="field">
          <label htmlFor="shift-notes">Notes (Optional)</label>
          <input id="shift-notes" type="text" maxLength={500} placeholder="Dinner rush, rain bonus…" value={notes} onChange={(e) => { setHasUserEdited(true); setNotes(e.target.value); }} />
        </div>
        <button className="btn-primary btn-block" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save Shift'}</button>
      </form>
    </section>
  );
}
