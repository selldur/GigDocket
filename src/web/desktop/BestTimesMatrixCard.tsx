import {
  DAYPARTS,
  WEEKDAY_DISPLAY_ORDER,
  WEEKDAY_LABELS,
  type BestTimeSlotsSummary,
} from '../../core/desktopInsights.js';
import { formatCents, formatDuration } from '../utils/format.js';

interface BestTimesMatrixCardProps {
  readonly data: BestTimeSlotsSummary;
}

/**
 * Accessible weekday × daypart `$/hr` heatmap showing when driving earns best.
 * Cells with `< 2` timed shifts display a dashed border so small samples stay honest.
 */
export function BestTimesMatrixCard({ data }: BestTimesMatrixCardProps) {
  const cellMap = new Map(
    data.cells.map((cell) => [`${cell.weekday}:${cell.daypart}`, cell]),
  );

  const bestLabel = data.bestSlot
    ? `${WEEKDAY_LABELS[data.bestSlot.weekday] ?? ''} ${
        DAYPARTS.find((d) => d.key === data.bestSlot?.daypart)?.label ?? ''
      } · ${formatCents(Math.round((data.bestSlot.dollarsPerHour ?? 0) * 100))}/hr`
    : 'No timed shifts yet';

  return (
    <section className="surface">
      <div className="desk-card-head">
        <div>
          <h3 className="desk-card-title">Best Days & Hours ($/hr)</h3>
          <p className="desk-card-note">
            Top slot: <strong>{bestLabel}</strong>
            {data.untimedShiftCount > 0
              ? ` · ${data.untimedShiftCount} untimed shift(s) excluded`
              : ''}
          </p>
        </div>
        <span className="desk-brand-tag tabular">
          {data.timedShiftCount} timed
        </span>
      </div>

      {data.timedShiftCount === 0 ? (
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          Log shifts with start and end times (or use the live timer) to unlock
          your hourly earnings heatmap.
        </p>
      ) : (
        <div className="heatmap-wrap">
          <div className="heatmap-grid" role="table" aria-label="Best Days and Hours dollars per hour">
            <div role="columnheader" />
            {DAYPARTS.map((part) => (
              <div key={part.key} className="heatmap-col-head" role="columnheader">
                {part.label}
                <span className="heatmap-col-sub">{part.rangeLabel}</span>
              </div>
            ))}

            {WEEKDAY_DISPLAY_ORDER.map((weekday) => (
              <div
                key={weekday}
                style={{ display: 'contents' }}
                role="row"
              >
                <div className="heatmap-row-label" role="rowheader">
                  {WEEKDAY_LABELS[weekday]}
                </div>
                {DAYPARTS.map((part) => {
                  const cell = cellMap.get(`${weekday}:${part.key}`);
                  const rate = cell?.dollarsPerHour ?? null;
                  const intensity =
                    rate !== null && data.maxDollarsPerHour > 0
                      ? Math.max(0.14, Math.min(0.68, (rate / data.maxDollarsPerHour) * 0.68))
                      : 0;
                  const bgStyle =
                    rate !== null
                      ? { backgroundColor: `rgba(52, 199, 89, ${intensity.toFixed(2)})` }
                      : undefined;
                  const title =
                    cell && cell.shiftCount > 0
                      ? `${WEEKDAY_LABELS[weekday]} ${part.label}: ${formatCents(Math.round((rate ?? 0) * 100))}/hr across ${cell.shiftCount} shift(s) (${formatDuration(cell.totalDurationMinutes)})${cell.lowSample ? ' — low sample' : ''}`
                      : `${WEEKDAY_LABELS[weekday]} ${part.label}: no timed shifts`;

                  return (
                    <div
                      key={`${weekday}:${part.key}`}
                      role="cell"
                      title={title}
                      className={`heatmap-cell ${rate !== null ? 'has-data' : ''} ${
                        cell?.lowSample ? 'low-sample' : ''
                      }`}
                      style={bgStyle}
                    >
                      <span className="heatmap-rate tabular">
                        {rate === null ? '—' : formatCents(Math.round(rate * 100))}
                      </span>
                      {cell && cell.shiftCount > 0 && (
                        <span className="heatmap-count tabular">
                          {cell.shiftCount} {cell.shiftCount === 1 ? 'sh' : 'sh'}
                          {cell.lowSample ? '*' : ''}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <p className="muted" style={{ margin: '10px 0 0', fontSize: 11 }}>
            * Dashed cells have fewer than 2 timed shifts (low sample).
          </p>
        </div>
      )}
    </section>
  );
}
