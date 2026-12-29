import {
  formatDuration,
  type BuiltShiftTimestamps,
} from '../utils/format.js';
import {
  ShiftSplitsEditor,
  type SplitLegDraft,
} from './ShiftSplitsEditor.js';

interface EditShiftFieldsProps {
  readonly startOdo: string;
  readonly endOdo: string;
  readonly platform: string;
  readonly gross: string;
  readonly tips: string;
  readonly stops: string;
  readonly splitRows: readonly SplitLegDraft[];
  readonly shiftDate: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly editTimestamps: BuiltShiftTimestamps | null;
  readonly onStartOdoChange: (value: string) => void;
  readonly onEndOdoChange: (value: string) => void;
  readonly onPlatformChange: (value: string) => void;
  readonly onGrossChange: (value: string) => void;
  readonly onTipsChange: (value: string) => void;
  readonly onStopsChange: (value: string) => void;
  readonly onSplitRowsChange: (rows: SplitLegDraft[]) => void;
  readonly onShiftDateChange: (value: string) => void;
  readonly onStartTimeChange: (value: string) => void;
  readonly onEndTimeChange: (value: string) => void;
}

/** Shift form inputs rendered inside `EditEntrySheet`. */
export function EditShiftFields({
  startOdo,
  endOdo,
  platform,
  gross,
  tips,
  stops,
  splitRows,
  shiftDate,
  startTime,
  endTime,
  editTimestamps,
  onStartOdoChange,
  onEndOdoChange,
  onPlatformChange,
  onGrossChange,
  onTipsChange,
  onStopsChange,
  onSplitRowsChange,
  onShiftDateChange,
  onStartTimeChange,
  onEndTimeChange,
}: EditShiftFieldsProps) {
  return (
    <>
      <div className="form-row-2">
        <div className="field">
          <label htmlFor="edit-start-odo">Start Odometer</label>
          <input
            id="edit-start-odo"
            type="text"
            inputMode="decimal"
            required
            value={startOdo}
            onChange={(e) => onStartOdoChange(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="edit-end-odo">End Odometer</label>
          <input
            id="edit-end-odo"
            type="text"
            inputMode="decimal"
            required
            value={endOdo}
            onChange={(e) => onEndOdoChange(e.target.value)}
          />
        </div>
      </div>

      <ShiftSplitsEditor
        idPrefix="edit-shift"
        platform={platform}
        gross={gross}
        tips={tips}
        splitRows={splitRows}
        showQuickChips={false}
        onPlatformChange={onPlatformChange}
        onGrossChange={onGrossChange}
        onTipsChange={onTipsChange}
        onSplitRowsChange={onSplitRowsChange}
      />

      <div className="form-row-2">
        <div className="field">
          <label htmlFor="edit-shift-date">Date</label>
          <input
            id="edit-shift-date"
            type="date"
            required
            value={shiftDate}
            onChange={(e) => onShiftDateChange(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="edit-shift-stops">Stops (Optional)</label>
          <input
            id="edit-shift-stops"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder="e.g. 14"
            value={stops}
            onChange={(e) => onStopsChange(e.target.value)}
          />
        </div>
      </div>

      <div className="form-row-2">
        <div className="field">
          <label htmlFor="edit-start-time">Start Time</label>
          <input
            id="edit-start-time"
            type="time"
            value={startTime}
            onChange={(e) => onStartTimeChange(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="edit-end-time">End Time</label>
          <input
            id="edit-end-time"
            type="time"
            value={endTime}
            onChange={(e) => onEndTimeChange(e.target.value)}
          />
        </div>
      </div>

      {editTimestamps && (
        <div className="distance-hint tabular" aria-live="polite">
          <span>Duration{editTimestamps.overnight ? ' (Overnight)' : ''}</span>
          <span>{formatDuration(editTimestamps.durationMinutes)}</span>
        </div>
      )}
    </>
  );
}
