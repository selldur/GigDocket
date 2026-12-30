import { useEffect, useState } from 'react';
import type { ActiveShift } from '../api/types.js';
import { formatElapsed } from '../utils/format.js';

interface LiveShiftPillProps {
  readonly activeShift: ActiveShift;
  readonly onEndShift: () => void;
}

/**
 * Floating iOS Dynamic-Island-style pill for an active live shift.
 * Owns its own 15s elapsed timer strictly while mounted (zero-cost when idle).
 */
export function LiveShiftPill({ activeShift, onEndShift }: LiveShiftPillProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 15_000);
    return () => window.clearInterval(id);
  }, [activeShift.startedAt]);

  const elapsed = formatElapsed(activeShift.startedAt, nowMs);
  const missingStartOdo = activeShift.startOdometer === null;
  const stopsCount = activeShift.stopsCount ?? 0;
  const stopsSegment =
    stopsCount > 0 ? ` · ${stopsCount} ${stopsCount === 1 ? 'stop' : 'stops'}` : '';

  return (
    <div
      className="live-shift-pill"
      role="region"
      aria-label={`Live shift active for ${elapsed}, ${
        missingStartOdo
          ? 'start odometer needed'
          : `start odometer ${activeShift.startOdometer}`
      }${stopsCount > 0 ? `, ${stopsCount} ${stopsCount === 1 ? 'stop' : 'stops'}` : ''}`}
    >
      <div className="live-shift-pill-info">
        <span className="live-dot" aria-hidden="true" />
        <span className="live-shift-elapsed tabular">{elapsed}</span>
        <span className="live-shift-odo tabular">
          {missingStartOdo ? '· Add start odo' : `· Odo ${activeShift.startOdometer}`}
          {stopsSegment}
        </span>
      </div>
      <button
        type="button"
        className="live-shift-end-btn"
        onClick={onEndShift}
      >
        {missingStartOdo ? 'Add Odo' : 'End Shift'}
      </button>
    </div>
  );
}
