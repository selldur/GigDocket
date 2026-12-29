import { useState } from 'react';
import type { ActiveShift, ToastPayload } from '../api/types.js';
import type { OfflineQueueItem } from '../utils/offlineQueue.js';
import { LiveShiftCard } from './LiveShiftCard.js';
import { MissedShiftForm } from './MissedShiftForm.js';
import { ShiftHistorySection } from './ShiftHistorySection.js';

type ShiftEntryMode = 'live' | 'missed';

interface ShiftsTabProps {
  readonly userId: string;
  readonly refreshToken: number;
  readonly activeShift: ActiveShift | null;
  readonly offlineQueue: readonly OfflineQueueItem[];
  readonly onActiveShiftChange: (shift: ActiveShift | null) => void;
  readonly onChanged: (payload: string | ToastPayload) => void;
  readonly onQueuedOffline: (message: string) => Promise<void>;
  readonly onOpenDiagnostics: () => void;
}

/** Shifts tab coordinating Live Shift, Missed Shift logging, and paginated Shift History. */
export function ShiftsTab({
  userId,
  refreshToken,
  activeShift,
  offlineQueue,
  onActiveShiftChange,
  onChanged,
  onQueuedOffline,
  onOpenDiagnostics,
}: ShiftsTabProps) {
  const [entryMode, setEntryMode] = useState<ShiftEntryMode>('live');
  const [historyReloadKey, setHistoryReloadKey] = useState(0);

  return (
    <>
      {!activeShift && (
        <div className="segmented" role="group" aria-label="Shift Entry Mode">
          <button
            type="button"
            aria-pressed={entryMode === 'live'}
            onClick={() => setEntryMode('live')}
          >
            Live Shift
          </button>
          <button
            type="button"
            aria-pressed={entryMode === 'missed'}
            onClick={() => setEntryMode('missed')}
          >
            Missed Log
          </button>
        </div>
      )}

      {activeShift || entryMode === 'live' ? (
        <LiveShiftCard
          userId={userId}
          activeShift={activeShift}
          offlineQueue={offlineQueue}
          onActiveShiftChange={onActiveShiftChange}
          onShiftEnded={() => setHistoryReloadKey((n) => n + 1)}
          onChanged={onChanged}
          onQueuedOffline={onQueuedOffline}
        />
      ) : (
        <MissedShiftForm
          userId={userId}
          onSaved={() => setHistoryReloadKey((n) => n + 1)}
          onChanged={onChanged}
          onQueuedOffline={onQueuedOffline}
        />
      )}

      <ShiftHistorySection
        userId={userId}
        refreshToken={refreshToken}
        reloadKey={historyReloadKey}
        onChanged={onChanged}
        onOpenDiagnostics={onOpenDiagnostics}
      />
    </>
  );
}
