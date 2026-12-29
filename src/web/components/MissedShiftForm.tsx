import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api/client.js';
import type { NewShiftPayload } from '../api/types.js';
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
  parseDollarsToCents,
  todayIsoDate,
} from '../utils/format.js';
import {
  defaultOfflineQueueStorage,
  generateOfflineId,
  isNetworkError,
} from '../utils/offlineQueue.js';
import { DraftResumeBanner } from './DraftResumeBanner.js';
import { PLATFORM_CHIPS } from './LiveShiftCard.js';

const MISSED_DRAFT_SCOPE = 'shift_missed';

interface ShiftMissedDraft {
  readonly startOdo: string;
  readonly endOdo: string;
  readonly platform: string;
  readonly gross: string;
  readonly tips: string;
  readonly shiftDate: string;
  readonly dateTouched: boolean;
  readonly startTime: string;
  readonly endTime: string;
  readonly notes: string;
}

interface MissedShiftFormProps {
  readonly userId: string;
  readonly onSaved: () => void;
  readonly onChanged: (message: string) => void;
  readonly onQueuedOffline: (message: string) => Promise<void>;
}

/** Form for logging a past/missed shift with draft checkpoints and offline queueing. */
export function MissedShiftForm({
  userId,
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
      startTime.trim() !== '' ||
      endTime.trim() !== '' ||
      notes.trim() !== '' ||
      dateTouched ||
      platform !== 'Uber';
    if (dirty) {
      saveDraft<ShiftMissedDraft>(userId, MISSED_DRAFT_SCOPE, {
        startOdo, endOdo, platform, gross, tips, shiftDate, dateTouched, startTime, endTime, notes,
      });
    } else {
      clearDraft(userId, MISSED_DRAFT_SCOPE);
    }
  }, [userId, hasUserEdited, startOdo, endOdo, platform, gross, tips, shiftDate, dateTouched, startTime, endTime, notes]);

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
    const grossCents = parseDollarsToCents(gross);
    if (grossCents === null) return setFormError('Enter a valid gross pay amount (e.g. 85.00).');
    const tipsCents = tips.trim() === '' ? 0 : parseDollarsToCents(tips);
    if (tipsCents === null) return setFormError('Enter a valid tips amount or leave it blank.');
    const hasStart = startTime.trim() !== '';
    const hasEnd = endTime.trim() !== '';
    if (hasStart !== hasEnd) return setFormError('Enter both start and end time, or leave both blank.');
    if (hasStart && hasEnd && !timestamps) return setFormError('Enter a valid date, start time, and end time.');

    setSaving(true);
    const payload: NewShiftPayload = {
      shiftDate,
      platform: platform.trim(),
      startOdometer: parsedStart,
      endOdometer: parsedEnd,
      grossCents,
      tipsCents,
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
        <div className="field">
          <label htmlFor="shift-platform">Platform</label>
          <div className="chip-row" role="group" aria-label="Quick platforms">
            {PLATFORM_CHIPS.map((chip) => (
              <button key={chip.value} type="button" aria-pressed={platform === chip.value} className={`chip ${platform === chip.value ? 'active' : ''}`} onClick={() => { setHasUserEdited(true); setPlatform(chip.value); }}>{chip.label}</button>
            ))}
          </div>
          <input id="shift-platform" type="text" required maxLength={64} value={platform} onChange={(e) => { setHasUserEdited(true); setPlatform(e.target.value); }} placeholder="Platform name" />
        </div>
        <div className="form-row-2">
          <div className="field">
            <label htmlFor="shift-gross">Gross Pay ($)</label>
            <input id="shift-gross" type="text" inputMode="decimal" autoComplete="off" required placeholder="0.00" value={gross} onChange={(e) => { setHasUserEdited(true); setGross(e.target.value); }} />
          </div>
          <div className="field">
            <label htmlFor="shift-tips">Tips ($)</label>
            <input id="shift-tips" type="text" inputMode="decimal" autoComplete="off" placeholder="0.00" value={tips} onChange={(e) => { setHasUserEdited(true); setTips(e.target.value); }} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="shift-date">Date</label>
          <input id="shift-date" type="date" required value={shiftDate} onChange={(e) => { setHasUserEdited(true); setDateTouched(true); setShiftDate(e.target.value); }} />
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
        <div className="field">
          <label htmlFor="shift-notes">Notes (Optional)</label>
          <input id="shift-notes" type="text" maxLength={500} placeholder="Dinner rush, rain bonus…" value={notes} onChange={(e) => { setHasUserEdited(true); setNotes(e.target.value); }} />
        </div>
        <button className="btn-primary btn-block" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save Shift'}</button>
      </form>
    </section>
  );
}
