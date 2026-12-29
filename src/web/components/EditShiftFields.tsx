import {
  formatDuration,
  type BuiltShiftTimestamps,
} from '../utils/format.js';

interface EditShiftFieldsProps {
  readonly startOdo: string;
  readonly endOdo: string;
  readonly platform: string;
  readonly gross: string;
  readonly tips: string;
  readonly shiftDate: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly editTimestamps: BuiltShiftTimestamps | null;
  readonly onStartOdoChange: (value: string) => void;
  readonly onEndOdoChange: (value: string) => void;
  readonly onPlatformChange: (value: string) => void;
  readonly onGrossChange: (value: string) => void;
  readonly onTipsChange: (value: string) => void;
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
  shiftDate,
  startTime,
  endTime,
  editTimestamps,
  onStartOdoChange,
  onEndOdoChange,
  onPlatformChange,
  onGrossChange,
  onTipsChange,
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

      <div className="field">
        <label htmlFor="edit-platform">Platform</label>
        <input
          id="edit-platform"
          type="text"
          required
          maxLength={64}
          value={platform}
          onChange={(e) => onPlatformChange(e.target.value)}
        />
      </div>

      <div className="form-row-2">
        <div className="field">
          <label htmlFor="edit-gross">Gross Pay ($)</label>
          <input
            id="edit-gross"
            type="text"
            inputMode="decimal"
            required
            value={gross}
            onChange={(e) => onGrossChange(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="edit-tips">Tips ($)</label>
          <input
            id="edit-tips"
            type="text"
            inputMode="decimal"
            value={tips}
            onChange={(e) => onTipsChange(e.target.value)}
          />
        </div>
      </div>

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
