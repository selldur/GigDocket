import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api/client.js';
import type { ActiveShift, GigPlatform, ToastPayload, Vehicle } from '../api/types.js';
import { clearDraft, loadDraft, saveDraft, type DraftCheckpoint } from '../utils/draftCheckpoint.js';
import { formatElapsed, formatLocalTime, formatMiles, localDateFromIsoTimestamp, parseStopsInput, todayIsoDate } from '../utils/format.js';
import {
  queueLiveShiftCancel,
  queueLiveShiftEnd,
  queueLiveShiftStart,
  queueLiveStartOdometerUpdate,
  queueLiveStopDelta,
} from '../utils/liveShiftQueue.js';
import {
  isLocalOfflineShiftId,
  isNetworkError,
  type OfflineQueueItem,
} from '../utils/offlineQueue.js';
import { DraftResumeBanner } from './DraftResumeBanner.js';
import { LiveStopCounter } from './LiveStopCounter.js';
import {
  ShiftSplitsEditor,
  validateShiftPayInput,
  type SplitLegDraft,
} from './ShiftSplitsEditor.js';
import { VehiclePickerField } from './VehiclePickerField.js';

interface ShiftEndDraft {
  readonly endOdo: string;
  readonly platform: string;
  readonly gross: string;
  readonly tips: string;
  readonly stops: string;
  readonly splitRows?: readonly SplitLegDraft[];
  readonly notes: string;
}

interface LiveShiftCardProps {
  readonly userId: string;
  readonly activeShift: ActiveShift | null;
  readonly vehicles: readonly Vehicle[];
  readonly platforms: readonly GigPlatform[];
  readonly offlineQueue: readonly OfflineQueueItem[];
  readonly onActiveShiftChange: (shift: ActiveShift | null) => void;
  readonly onShiftEnded: () => void;
  readonly onChanged: (payload: string | ToastPayload) => void;
  readonly onQueuedOffline: (message: string) => Promise<void>;
}

/** Handles starting, running, stop-counting, discarding, and ending a live shift. */
export function LiveShiftCard({
  userId,
  activeShift,
  vehicles,
  platforms,
  offlineQueue,
  onActiveShiftChange,
  onShiftEnded,
  onChanged,
  onQueuedOffline,
}: LiveShiftCardProps) {
  // Domain invariant: Start & End odometer ALWAYS start blank and reset blank.
  const [startOdo, setStartOdo] = useState('');
  const [endOdo, setEndOdo] = useState('');
  const [platform, setPlatform] = useState('Uber');
  const [gross, setGross] = useState('');
  const [tips, setTips] = useState('');
  const [stops, setStops] = useState('');
  const [splitRows, setSplitRows] = useState<SplitLegDraft[]>([]);
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [stopBusy, setStopBusy] = useState(false);
  const [stopsEdited, setStopsEdited] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [hasUserEdited, setHasUserEdited] = useState(false);
  const [draft, setDraft] = useState<DraftCheckpoint<ShiftEndDraft> | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const discardTimerRef = useRef<number | null>(null);
  const draftScope = activeShift ? `shift_end:${activeShift.id}` : null;

  useEffect(() => () => {
    if (discardTimerRef.current !== null) window.clearTimeout(discardTimerRef.current);
  }, []);

  const startedAt = activeShift?.startedAt ?? null;
  useEffect(() => {
    if (!startedAt) {
      setConfirmDiscard(false);
      return;
    }
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, [startedAt]);

  useEffect(() => {
    if (activeShift?.notes) {
      setNotes((prev) => (prev === '' ? activeShift.notes : prev));
    }
    setVehicleId(activeShift?.vehicleId ?? null);
  }, [activeShift?.id, activeShift?.notes, activeShift?.vehicleId]);

  useEffect(() => {
    setHasUserEdited(false);
    setDraft(draftScope ? loadDraft<ShiftEndDraft>(userId, draftScope) : null);
  }, [userId, draftScope]);

  useEffect(() => {
    setStopsEdited(false);
    setStops(
      activeShift?.stopsCount !== null && activeShift?.stopsCount !== undefined
        ? String(activeShift.stopsCount)
        : '',
    );
  }, [activeShift?.id]);

  useEffect(() => {
    if (!stopsEdited) {
      setStops(
        activeShift?.stopsCount !== null && activeShift?.stopsCount !== undefined
          ? String(activeShift.stopsCount)
          : '',
      );
    }
  }, [activeShift?.stopsCount, stopsEdited]);

  useEffect(() => {
    if (!hasUserEdited || !draftScope || !activeShift) return;
    const hasCustomNotes = notes.trim() !== '' && notes !== activeShift.notes;
    const dirty = endOdo.trim() !== '' || gross.trim() !== '' || tips.trim() !== '' || stopsEdited || splitRows.length >= 2 || hasCustomNotes || platform !== 'Uber';
    if (dirty) saveDraft<ShiftEndDraft>(userId, draftScope, { endOdo, platform, gross, tips, stops, splitRows, notes });
    else clearDraft(userId, draftScope);
  }, [userId, draftScope, hasUserEdited, activeShift, endOdo, platform, gross, tips, stops, stopsEdited, splitRows, notes]);

  const parsedStart = startOdo.trim() === '' ? null : Number(startOdo);
  const parsedEnd = endOdo.trim() === '' ? null : Number(endOdo);
  const effectiveStartOdo = activeShift
    ? activeShift.startOdometer ??
      (parsedStart !== null && Number.isFinite(parsedStart) && parsedStart >= 0
        ? parsedStart
        : null)
    : null;
  const liveDelta =
    effectiveStartOdo !== null && parsedEnd !== null && Number.isFinite(parsedEnd)
      ? parsedEnd - effectiveStartOdo
      : null;

  function resetEndState(shiftId: string) {
    clearDraft(userId, `shift_end:${shiftId}`);
    setDraft(null);
    setHasUserEdited(false);
    setStopsEdited(false);
    setStartOdo('');
    setEndOdo('');
    setGross('');
    setTips('');
    setStops('');
    setSplitRows([]);
    setNotes('');
    setConfirmDiscard(false);
  }

  function handleResumeDraft() {
    if (!draft) return;
    const d = draft.data;
    setEndOdo(typeof d.endOdo === 'string' ? d.endOdo : '');
    setPlatform(typeof d.platform === 'string' && d.platform !== '' ? d.platform : 'Uber');
    setGross(typeof d.gross === 'string' ? d.gross : '');
    setTips(typeof d.tips === 'string' ? d.tips : '');
    setStops(typeof d.stops === 'string' ? d.stops : '');
    setStopsEdited(typeof d.stops === 'string' && d.stops.trim() !== '');
    setSplitRows(Array.isArray(d.splitRows) ? [...d.splitRows] : []);
    setNotes(typeof d.notes === 'string' ? d.notes : '');
    setDraft(null);
    setHasUserEdited(true);
  }

  async function handleStart(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    let validatedStart: number | undefined;
    if (startOdo.trim() !== '') {
      if (parsedStart === null || !Number.isFinite(parsedStart) || parsedStart < 0 || parsedStart > 9_999_999) {
        setFormError('Enter a valid start odometer reading or leave it blank.');
        return;
      }
      validatedStart = parsedStart;
    }
    setSaving(true);
    const activeVehicles = vehicles.filter((v) => v.archivedAt === null);
    const defaultVehicleId =
      activeVehicles.length >= 2
        ? (vehicleId ?? (activeVehicles.find((v) => v.isDefault) ?? activeVehicles[0])?.id ?? null)
        : null;
    const payload = {
      ...(validatedStart !== undefined ? { startOdometer: validatedStart } : {}),
      ...(defaultVehicleId ? { vehicleId: defaultVehicleId } : {}),
      startedAt: new Date().toISOString(),
      notes: notes.trim() || undefined,
    };
    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await queueLiveShiftStart(userId, payload);
        setStartOdo('');
        setNotes('');
        await onQueuedOffline('Shift started offline — queued for sync.');
        return;
      }
      const res = await api.startShift(payload);
      setStartOdo('');
      setNotes('');
      onActiveShiftChange(res.activeShift);
      onChanged(validatedStart !== undefined ? 'Shift started.' : 'Shift timer started — add start odometer at your car.');
    } catch (err) {
      if (isNetworkError(err)) {
        await queueLiveShiftStart(userId, payload);
        setStartOdo('');
        setNotes('');
        await onQueuedOffline('Shift started offline — queued for sync.');
        return;
      }
      setFormError(err instanceof ApiError ? err.message : 'Could not start shift.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveStartOdo() {
    if (!activeShift) return;
    setFormError(null);
    if (parsedStart === null || !Number.isFinite(parsedStart) || parsedStart < 0 || parsedStart > 9_999_999) {
      setFormError('Enter a valid start odometer reading.');
      return;
    }
    setSaving(true);
    try {
      if (isLocalOfflineShiftId(activeShift.id) || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        const mode = await queueLiveStartOdometerUpdate(userId, activeShift, offlineQueue, parsedStart);
        setStartOdo('');
        await onQueuedOffline(mode === 'local' ? 'Start odometer saved offline.' : 'Start odometer queued offline.');
        return;
      }
      const res = await api.updateActiveShift({ startOdometer: parsedStart });
      setStartOdo('');
      onActiveShiftChange(res.activeShift);
      onChanged('Start odometer saved.');
    } catch (err) {
      if (isNetworkError(err)) {
        await queueLiveStartOdometerUpdate(userId, activeShift, offlineQueue, parsedStart);
        setStartOdo('');
        await onQueuedOffline('Start odometer queued offline.');
        return;
      }
      setFormError(err instanceof ApiError ? err.message : 'Could not save start odometer.');
    } finally {
      setSaving(false);
    }
  }

  async function handleStopDelta(delta: 1 | -1) {
    const nextStops = (activeShift?.stopsCount ?? 0) + delta;
    if (!activeShift || stopBusy || nextStops < 0 || nextStops > 10_000) return;
    setFormError(null);
    setStopBusy(true);
    try {
      if (isLocalOfflineShiftId(activeShift.id) || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        const mode = await queueLiveStopDelta(userId, activeShift, offlineQueue, delta);
        if (mode === 'local') setStopsEdited(false);
        await onQueuedOffline(delta > 0 ? '+1 stop saved offline.' : 'Stop count updated offline.');
        return;
      }
      const res = await api.updateActiveShift({ stopsDelta: delta });
      setStopsEdited(false);
      onActiveShiftChange(res.activeShift);
    } catch (err) {
      if (isNetworkError(err)) {
        await queueLiveStopDelta(userId, activeShift, offlineQueue, delta);
        await onQueuedOffline(delta > 0 ? '+1 stop queued offline.' : 'Stop undo queued offline.');
        return;
      }
      setFormError(err instanceof ApiError ? err.message : 'Could not update stop count.');
    } finally {
      setStopBusy(false);
    }
  }

  async function handleEnd(e: FormEvent) {
    e.preventDefault();
    if (!activeShift) return;
    setFormError(null);
    if (effectiveStartOdo === null) return setFormError('Enter your start odometer reading before ending this shift.');
    if (parsedEnd === null || !Number.isFinite(parsedEnd)) return setFormError('Enter your end odometer reading.');
    if (parsedEnd <= effectiveStartOdo) return setFormError('End odometer must be greater than start odometer.');
    const pay = validateShiftPayInput(platform, gross, tips, splitRows);
    if (!pay.ok) return setFormError(pay.error);
    const stopsCount = parseStopsInput(stops);
    if (stopsCount === 'invalid') return setFormError('Enter a valid whole number of stops (0–10,000) or leave it blank.');

    setSaving(true);
    const payload = {
      ...(activeShift.startOdometer === null ? { startOdometer: effectiveStartOdo } : {}),
      endOdometer: parsedEnd,
      platform: pay.platform,
      grossCents: pay.grossCents,
      tipsCents: pay.tipsCents,
      ...(stopsEdited && stopsCount === null ? { stopsCount: null } : stopsCount !== null ? { stopsCount } : {}),
      ...(pay.splits ? { splits: pay.splits } : {}),
      ...(vehicleId ? { vehicleId } : {}),
      notes: notes.trim() || undefined,
      endedAt: new Date().toISOString(),
      shiftDate: localDateFromIsoTimestamp(activeShift.startedAt) ?? todayIsoDate(),
    };
    try {
      if (isLocalOfflineShiftId(activeShift.id) || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        const mode = await queueLiveShiftEnd(userId, activeShift, offlineQueue, payload);
        resetEndState(activeShift.id);
        await onQueuedOffline(mode === 'collapsed' ? 'Shift saved offline — queued for sync.' : 'Shift end queued offline — will sync when online.');
        return;
      }
      await api.endShift(payload);
      resetEndState(activeShift.id);
      onActiveShiftChange(null);
      onShiftEnded();
      onChanged('Shift ended and saved.');
    } catch (err) {
      if (isNetworkError(err)) {
        await queueLiveShiftEnd(userId, activeShift, offlineQueue, payload);
        resetEndState(activeShift.id);
        await onQueuedOffline('Shift end queued offline — will sync when online.');
        return;
      }
      setFormError(err instanceof ApiError ? err.message : 'Could not end shift.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDiscard() {
    if (!activeShift) return;
    if (!confirmDiscard) {
      setConfirmDiscard(true);
      if (discardTimerRef.current !== null) window.clearTimeout(discardTimerRef.current);
      discardTimerRef.current = window.setTimeout(() => { setConfirmDiscard(false); discardTimerRef.current = null; }, 4000);
      return;
    }
    setConfirmDiscard(false);
    if (discardTimerRef.current !== null) {
      window.clearTimeout(discardTimerRef.current);
      discardTimerRef.current = null;
    }
    setSaving(true);
    setFormError(null);
    try {
      if (isLocalOfflineShiftId(activeShift.id) || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        const mode = await queueLiveShiftCancel(userId, activeShift.id);
        resetEndState(activeShift.id);
        await onQueuedOffline(mode === 'local' ? 'Offline shift discarded.' : 'Shift discard queued offline — will sync when online.');
        return;
      }
      await api.cancelActiveShift();
      resetEndState(activeShift.id);
      onActiveShiftChange(null);
      onChanged('Active shift discarded.');
    } catch (err) {
      if (isNetworkError(err)) {
        await queueLiveShiftCancel(userId, activeShift.id);
        resetEndState(activeShift.id);
        await onQueuedOffline('Shift discard queued offline — will sync when online.');
        return;
      }
      setFormError(err instanceof ApiError ? err.message : 'Could not discard shift.');
    } finally {
      setSaving(false);
    }
  }

  if (!activeShift) {
    return (
      <section className="surface">
        <h2 className="section-title">Start Live Shift</h2>
        <form className="form-stack" onSubmit={handleStart}>
          {formError && <div className="error-banner" role="alert">{formError}</div>}
          <div className="field">
            <label htmlFor="live-start-odo">Start Odometer (Optional)</label>
            <input id="live-start-odo" type="text" inputMode="decimal" autoComplete="off" placeholder="Add now or later" value={startOdo} onChange={(e) => setStartOdo(e.target.value)} />
          </div>
          <VehiclePickerField id="live-start-vehicle" vehicles={vehicles} value={vehicleId} onChange={setVehicleId} />
          <div className="field">
            <label htmlFor="live-start-notes">Notes (Optional)</label>
            <input id="live-start-notes" type="text" maxLength={500} placeholder="Dinner rush, rain bonus…" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <button className="btn-primary btn-block" type="submit" disabled={saving}>{saving ? 'Starting…' : 'Start Shift'}</button>
        </form>
      </section>
    );
  }

  return (
    <section className="surface">
      <div className="live-shift-banner live-shift-banner--inline">
        <div className="live-shift-info">
          <div className="live-shift-header">
            <span className="live-shift-dot" aria-hidden="true" />
            <span className="live-shift-title">Live Shift</span>
            <span className="live-shift-elapsed tabular">{formatElapsed(activeShift.startedAt, nowMs)}</span>
          </div>
          <div className="row-sub tabular">
            Started at {formatLocalTime(activeShift.startedAt)} ·{' '}
            {activeShift.startOdometer !== null ? `Start Odo ${activeShift.startOdometer}` : 'Start Odo pending'}
          </div>
        </div>
        <LiveStopCounter
          stopsCount={activeShift.stopsCount}
          busy={saving || stopBusy}
          onDelta={(delta) => void handleStopDelta(delta)}
        />
      </div>
      <form className="form-stack" style={{ marginTop: 12 }} onSubmit={handleEnd}>
        {formError && <div className="error-banner" role="alert">{formError}</div>}
        {draft && !hasUserEdited && (
          <DraftResumeBanner
            savedAt={draft.savedAt}
            onResume={handleResumeDraft}
            onDiscard={() => { if (draftScope) clearDraft(userId, draftScope); setDraft(null); }}
          />
        )}
        {activeShift.startOdometer === null && (
          <div className="form-stack">
            <div className="field">
              <label htmlFor="live-deferred-start-odo">Start Odometer (Add at Car)</label>
              <input id="live-deferred-start-odo" type="text" inputMode="decimal" autoComplete="off" placeholder="e.g. 42100.5" value={startOdo} onChange={(e) => setStartOdo(e.target.value)} />
            </div>
            <button className="btn-secondary btn-block" type="button" disabled={saving} onClick={() => void handleSaveStartOdo()}>
              Save Start Odometer
            </button>
          </div>
        )}
        <div className="field">
          <label htmlFor="live-end-odo">End Odometer</label>
          <input id="live-end-odo" type="text" inputMode="decimal" autoComplete="off" required placeholder="e.g. 42148.2" value={endOdo} onChange={(e) => { setHasUserEdited(true); setEndOdo(e.target.value); }} />
        </div>
        {liveDelta !== null && (
          <div className={`distance-hint tabular ${liveDelta <= 0 ? 'error' : ''}`} aria-live="polite">
            <span>Shift Distance</span>
            <span>{liveDelta <= 0 ? 'End must exceed start' : `${formatMiles(liveDelta)} mi`}</span>
          </div>
        )}
        <ShiftSplitsEditor
          idPrefix="live-shift"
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
        <div className="field">
          <label htmlFor="live-shift-stops">Stops (Optional)</label>
          <input id="live-shift-stops" type="text" inputMode="numeric" autoComplete="off" placeholder="e.g. 14" value={stops} onChange={(e) => { setHasUserEdited(true); setStopsEdited(true); setStops(e.target.value); }} />
        </div>
        <VehiclePickerField id="live-end-vehicle" vehicles={vehicles} value={vehicleId} onChange={setVehicleId} />
        <div className="field">
          <label htmlFor="live-end-notes">Notes (Optional)</label>
          <input id="live-end-notes" type="text" maxLength={500} placeholder="Dinner rush, rain bonus…" value={notes} onChange={(e) => { setHasUserEdited(true); setNotes(e.target.value); }} />
        </div>
        <button className="btn-primary btn-block" type="submit" disabled={saving}>{saving ? 'Ending Shift…' : 'End Shift'}</button>
        <button className="btn-secondary btn-block" type="button" disabled={saving} onClick={() => void handleDiscard()}>{confirmDiscard ? 'Tap Again to Discard Shift' : 'Discard Shift'}</button>
      </form>
    </section>
  );
}
