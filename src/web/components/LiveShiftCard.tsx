import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api/client.js';
import type { ActiveShift, ToastPayload } from '../api/types.js';
import { clearDraft, loadDraft, saveDraft, type DraftCheckpoint } from '../utils/draftCheckpoint.js';
import { formatElapsed, formatLocalTime, formatMiles, localDateFromIsoTimestamp, parseDollarsToCents, todayIsoDate } from '../utils/format.js';
import {
  OFFLINE_SHIFT_ID_PREFIX,
  defaultOfflineQueueStorage,
  generateOfflineId,
  isLocalOfflineShiftId,
  isNetworkError,
  type OfflineQueueItem,
  type OfflineStartShiftItem,
} from '../utils/offlineQueue.js';
import { collapseOfflineShiftEnd } from '../utils/offlineSync.js';
import { DraftResumeBanner } from './DraftResumeBanner.js';

/** Quick-select gig platform chips shared by live and missed shift forms. */
export const PLATFORM_CHIPS: readonly { readonly label: string; readonly value: string }[] = [
  { label: 'Uber', value: 'Uber' },
  { label: 'DoorDash', value: 'DoorDash' },
  { label: 'Instacart', value: 'Instacart' },
  { label: 'Spark', value: 'Spark' },
  { label: 'Flex', value: 'Amazon Flex' },
  { label: 'Lyft', value: 'Lyft' },
];

interface ShiftEndDraft {
  readonly endOdo: string;
  readonly platform: string;
  readonly gross: string;
  readonly tips: string;
  readonly notes: string;
}

interface LiveShiftCardProps {
  readonly userId: string;
  readonly activeShift: ActiveShift | null;
  readonly offlineQueue: readonly OfflineQueueItem[];
  readonly onActiveShiftChange: (shift: ActiveShift | null) => void;
  readonly onShiftEnded: () => void;
  readonly onChanged: (payload: string | ToastPayload) => void;
  readonly onQueuedOffline: (message: string) => Promise<void>;
}

/** Handles starting, running, discarding, and ending a live shift with offline queueing. */
export function LiveShiftCard({
  userId,
  activeShift,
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
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [hasUserEdited, setHasUserEdited] = useState(false);
  const [draft, setDraft] = useState<DraftCheckpoint<ShiftEndDraft> | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const discardTimerRef = useRef<number | null>(null);
  const draftScope = activeShift ? `shift_end:${activeShift.id}` : null;

  useEffect(() => {
    return () => {
      if (discardTimerRef.current !== null) window.clearTimeout(discardTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!activeShift) {
      setConfirmDiscard(false);
      return;
    }
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, [activeShift]);

  useEffect(() => {
    if (activeShift?.notes) {
      setNotes((prev) => (prev === '' ? activeShift.notes : prev));
    }
  }, [activeShift?.id, activeShift?.notes]);

  useEffect(() => {
    setHasUserEdited(false);
    setDraft(draftScope ? loadDraft<ShiftEndDraft>(userId, draftScope) : null);
  }, [userId, draftScope]);

  useEffect(() => {
    if (!hasUserEdited || !draftScope || !activeShift) return;
    const hasCustomNotes = notes.trim() !== '' && notes !== activeShift.notes;
    const dirty = endOdo.trim() !== '' || gross.trim() !== '' || tips.trim() !== '' || hasCustomNotes || platform !== 'Uber';
    if (dirty) saveDraft<ShiftEndDraft>(userId, draftScope, { endOdo, platform, gross, tips, notes });
    else clearDraft(userId, draftScope);
  }, [userId, draftScope, hasUserEdited, activeShift, endOdo, platform, gross, tips, notes]);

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
    setStartOdo('');
    setEndOdo('');
    setGross('');
    setTips('');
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
    setNotes(typeof d.notes === 'string' ? d.notes : '');
    setDraft(null);
    setHasUserEdited(true);
  }

  async function queueStartOffline(payload: { startOdometer?: number; startedAt: string; notes?: string }) {
    await defaultOfflineQueueStorage.put({
      id: generateOfflineId(OFFLINE_SHIFT_ID_PREFIX), userId, createdAt: Date.now(), kind: 'start_shift', payload, lastError: null,
    });
    setStartOdo('');
    setNotes('');
    await onQueuedOffline('Shift started offline — queued for sync.');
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
    const payload = {
      ...(validatedStart !== undefined ? { startOdometer: validatedStart } : {}),
      startedAt: new Date().toISOString(),
      notes: notes.trim() || undefined,
    };
    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await queueStartOffline(payload);
        return;
      }
      const res = await api.startShift(payload);
      setStartOdo('');
      setNotes('');
      onActiveShiftChange(res.activeShift);
      onChanged(validatedStart !== undefined ? 'Shift started.' : 'Shift timer started — add start odometer at your car.');
    } catch (err) {
      if (isNetworkError(err)) {
        await queueStartOffline(payload);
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
    const queueUpdateOffline = async () => {
      await defaultOfflineQueueStorage.put({
        id: generateOfflineId('offline-start-odo-'), userId, createdAt: Date.now(), kind: 'update_active_shift',
        activeShiftId: activeShift.id, payload: { startOdometer: parsedStart }, lastError: null,
      });
      setStartOdo('');
      await onQueuedOffline('Start odometer queued offline.');
    };

    try {
      if (isLocalOfflineShiftId(activeShift.id)) {
        const localStart = offlineQueue.find(
          (item): item is OfflineStartShiftItem => item.id === activeShift.id && item.kind === 'start_shift',
        );
        if (localStart) {
          await defaultOfflineQueueStorage.put({
            ...localStart,
            payload: { ...localStart.payload, startOdometer: parsedStart },
            lastError: null,
          });
          setStartOdo('');
          await onQueuedOffline('Start odometer saved offline.');
          return;
        }
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await queueUpdateOffline();
        return;
      }
      const res = await api.updateActiveShift({ startOdometer: parsedStart });
      setStartOdo('');
      onActiveShiftChange(res.activeShift);
      onChanged('Start odometer saved.');
    } catch (err) {
      if (isNetworkError(err)) {
        await queueUpdateOffline();
        return;
      }
      setFormError(err instanceof ApiError ? err.message : 'Could not save start odometer.');
    } finally {
      setSaving(false);
    }
  }

  async function handleEnd(e: FormEvent) {
    e.preventDefault();
    if (!activeShift) return;
    setFormError(null);
    if (effectiveStartOdo === null) return setFormError('Enter your start odometer reading before ending this shift.');
    if (parsedEnd === null || !Number.isFinite(parsedEnd)) return setFormError('Enter your end odometer reading.');
    if (parsedEnd <= effectiveStartOdo) return setFormError('End odometer must be greater than start odometer.');
    const grossCents = parseDollarsToCents(gross);
    if (grossCents === null) return setFormError('Enter a valid gross pay amount (e.g. 85.00).');
    const tipsCents = tips.trim() === '' ? 0 : parseDollarsToCents(tips);
    if (tipsCents === null) return setFormError('Enter a valid tips amount or leave it blank.');

    setSaving(true);
    const payload = {
      ...(activeShift.startOdometer === null ? { startOdometer: effectiveStartOdo } : {}),
      endOdometer: parsedEnd, platform: platform.trim(), grossCents, tipsCents,
      notes: notes.trim() || undefined, endedAt: new Date().toISOString(), shiftDate: localDateFromIsoTimestamp(activeShift.startedAt) ?? todayIsoDate(),
    };
    const queueEndOffline = async () => {
      await defaultOfflineQueueStorage.put({
        id: generateOfflineId('offline-end-'), userId, createdAt: Date.now(), kind: 'end_shift', activeShiftId: activeShift.id, payload, lastError: null,
      });
      resetEndState(activeShift.id);
      await onQueuedOffline('Shift end queued offline — will sync when online.');
    };

    try {
      if (isLocalOfflineShiftId(activeShift.id)) {
        const localStart = offlineQueue.find(
          (item): item is OfflineStartShiftItem => item.id === activeShift.id && item.kind === 'start_shift',
        );
        if (localStart) {
          await collapseOfflineShiftEnd(defaultOfflineQueueStorage, userId, localStart, payload);
          resetEndState(activeShift.id);
          await onQueuedOffline('Shift saved offline — queued for sync.');
          return;
        }
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await queueEndOffline();
        return;
      }
      await api.endShift(payload);
      resetEndState(activeShift.id);
      onActiveShiftChange(null);
      onShiftEnded();
      onChanged('Shift ended and saved.');
    } catch (err) {
      if (isNetworkError(err)) {
        await queueEndOffline();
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
    const queueCancelOffline = async () => {
      await defaultOfflineQueueStorage.put({
        id: generateOfflineId('offline-cancel-'),
        userId,
        createdAt: Date.now(),
        kind: 'cancel_shift',
        activeShiftId: activeShift.id,
        lastError: null,
      });
      resetEndState(activeShift.id);
      await onQueuedOffline('Shift discard queued offline — will sync when online.');
    };
    try {
      if (isLocalOfflineShiftId(activeShift.id)) {
        await defaultOfflineQueueStorage.remove(activeShift.id);
        resetEndState(activeShift.id);
        await onQueuedOffline('Offline shift discarded.');
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await queueCancelOffline();
        return;
      }
      await api.cancelActiveShift();
      resetEndState(activeShift.id);
      onActiveShiftChange(null);
      onChanged('Active shift discarded.');
    } catch (err) {
      if (isNetworkError(err)) {
        await queueCancelOffline();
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
            <input id="live-start-odo" type="text" inputMode="decimal" autoComplete="off" placeholder="Enter now or when at car" value={startOdo} onChange={(e) => setStartOdo(e.target.value)} />
          </div>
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
        <div className="field">
          <label htmlFor="live-shift-platform">Platform</label>
          <div className="chip-row" role="group" aria-label="Quick platforms">
            {PLATFORM_CHIPS.map((chip) => (
              <button key={chip.value} type="button" aria-pressed={platform === chip.value} className={`chip ${platform === chip.value ? 'active' : ''}`} onClick={() => { setHasUserEdited(true); setPlatform(chip.value); }}>{chip.label}</button>
            ))}
          </div>
          <input id="live-shift-platform" type="text" required maxLength={64} value={platform} onChange={(e) => { setHasUserEdited(true); setPlatform(e.target.value); }} placeholder="Platform name" />
        </div>
        <div className="form-row-2">
          <div className="field">
            <label htmlFor="live-shift-gross">Gross Pay ($)</label>
            <input id="live-shift-gross" type="text" inputMode="decimal" autoComplete="off" required placeholder="0.00" value={gross} onChange={(e) => { setHasUserEdited(true); setGross(e.target.value); }} />
          </div>
          <div className="field">
            <label htmlFor="live-shift-tips">Tips ($)</label>
            <input id="live-shift-tips" type="text" inputMode="decimal" autoComplete="off" placeholder="0.00" value={tips} onChange={(e) => { setHasUserEdited(true); setTips(e.target.value); }} />
          </div>
        </div>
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
