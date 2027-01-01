import { useState } from 'react';
import type { ActiveShift, GigPlatform, ToastPayload, Vehicle } from '../api/types.js';
import type { OfflineQueueItem } from '../utils/offlineQueue.js';
import { LiveShiftCard } from './LiveShiftCard.js';
import { MissedShiftForm } from './MissedShiftForm.js';
import { ShiftHistorySection } from './ShiftHistorySection.js';
import { CsvImportMobileNotice } from '../mobile/CsvImportMobileNotice.js';

type ShiftEntryMode = 'live' | 'missed';

interface ShiftsTabProps {
  readonly userId: string;
  readonly refreshToken: number;
  readonly activeShift: ActiveShift | null;
  readonly vehicles: readonly Vehicle[];
  readonly platforms: readonly GigPlatform[];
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
  vehicles,
  platforms,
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
          vehicles={vehicles}
          platforms={platforms}
          offlineQueue={offlineQueue}
          onActiveShiftChange={onActiveShiftChange}
          onShiftEnded={() => setHistoryReloadKey((n) => n + 1)}
          onChanged={onChanged}
          onQueuedOffline={onQueuedOffline}
        />
      ) : (
        <MissedShiftForm
          userId={userId}
          vehicles={vehicles}
          platforms={platforms}
          onSaved={() => setHistoryReloadKey((n) => n + 1)}
          onChanged={onChanged}
          onQueuedOffline={onQueuedOffline}
        />
      )}

      <CsvImportMobileNotice entityType="shift" />

      <ShiftHistorySection
        userId={userId}
        refreshToken={refreshToken}
        reloadKey={historyReloadKey}
        vehicles={vehicles}
        onChanged={onChanged}
        onOpenDiagnostics={onOpenDiagnostics}
      />
    </>
  );
}
