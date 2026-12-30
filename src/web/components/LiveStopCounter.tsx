interface LiveStopCounterProps {
  readonly stopsCount: number | null;
  readonly busy: boolean;
  readonly onDelta: (delta: 1 | -1) => void;
}

/**
 * Tactile `+1 Stop` counter with subtle `−1` undo for active live shifts.
 * Touch targets stay >= 44px for safe one-handed vehicle-parked taps.
 */
export function LiveStopCounter({
  stopsCount,
  busy,
  onDelta,
}: LiveStopCounterProps) {
  const count = stopsCount ?? 0;
  const label = count === 1 ? '1 stop' : `${count} stops`;

  return (
    <div className="live-stop-counter" role="group" aria-label="Live stop counter">
      <div className="live-stop-readout">
        <span className="live-stop-label">Stops</span>
        <span className="live-stop-value tabular" aria-live="polite">
          {label}
        </span>
      </div>
      <div className="live-stop-actions">
        {count > 0 && (
          <button
            type="button"
            className="live-stop-btn live-stop-btn--minus"
            aria-label="Remove one stop"
            disabled={busy}
            onClick={() => onDelta(-1)}
          >
            −1
          </button>
        )}
        <button
          type="button"
          className="live-stop-btn live-stop-btn--plus"
          aria-label="Add one stop"
          disabled={busy}
          onClick={() => onDelta(1)}
        >
          +1 Stop
        </button>
      </div>
    </div>
  );
}
