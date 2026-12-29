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

  return (
    <div
      className="live-shift-pill"
      role="status"
      aria-live="polite"
      aria-label={`Live shift active for ${elapsed}, start odometer ${activeShift.startOdometer}`}
    >
      <div className="live-shift-pill-info">
        <span className="live-dot" aria-hidden="true" />
        <span className="live-shift-elapsed tabular">{elapsed}</span>
        <span className="live-shift-odo tabular">
          · Odo {activeShift.startOdometer}
        </span>
      </div>
      <button
        type="button"
        className="live-shift-end-btn"
        onClick={onEndShift}
      >
        End Shift
      </button>
    </div>
  );
}
