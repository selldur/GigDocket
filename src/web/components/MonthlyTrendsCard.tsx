import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type { MonthlyTrendPoint } from '../api/types.js';
import {
  formatCents,
  formatFuelCostPerMile,
  formatMiles,
  formatMpg,
} from '../utils/format.js';
import { LoadErrorBox } from './LoadErrorBox.js';

type TrendMode = 'fuel' | 'earnings';

const MONTH_SHORT_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

interface MonthlyTrendsCardProps {
  readonly refreshToken: number;
  readonly onOpenDiagnostics: () => void;
}

/** Lightweight inline SVG trend chart for monthly MPG/fuel and Net/$/hr metrics. */
export function MonthlyTrendsCard({
  refreshToken,
  onOpenDiagnostics,
}: MonthlyTrendsCardProps) {
  const [months, setMonths] = useState<MonthlyTrendPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<TrendMode>('fuel');
  const [selectedMonthKey, setSelectedMonthKey] = useState<string | null>(null);

  const loadTrends = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getMonthlyTrends(12);
      setMonths([...res.months]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load monthly trends.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTrends();
  }, [loadTrends, refreshToken]);

  const plotted = useMemo(
    () =>
      mode === 'fuel'
        ? months.filter((m) => m.avgMpg !== null)
        : months.filter((m) => m.shiftCount > 0 || m.expenseCount > 0),
    [months, mode],
  );

  const activePoint = useMemo(() => {
    if (plotted.length === 0) return null;
    const matched = selectedMonthKey
      ? plotted.find((m) => m.month === selectedMonthKey)
      : undefined;
    return matched ?? plotted[plotted.length - 1] ?? null;
  }, [plotted, selectedMonthKey]);

  const chartSeries = useMemo(() => buildChartSeries(plotted, mode), [plotted, mode]);

  const subtitle =
    plotted.length >= 2
      ? `${plotted.length} months · tap a point to inspect`
      : 'Across up to 12 logged months';

  return (
    <section className="surface" aria-label="Monthly Trends">
      <div className="insights-header">
        <div>
          <div className="row-title">Monthly Trends</div>
          <div className="row-sub tabular">{subtitle}</div>
        </div>
        <div className="insights-chips" role="group" aria-label="Trend Metric">
          <button
            type="button"
            className={`insights-chip ${mode === 'fuel' ? 'active' : ''}`}
            aria-pressed={mode === 'fuel'}
            onClick={() => setMode('fuel')}
          >
            MPG &amp; Fuel
          </button>
          <button
            type="button"
            className={`insights-chip ${mode === 'earnings' ? 'active' : ''}`}
            aria-pressed={mode === 'earnings'}
            onClick={() => setMode('earnings')}
          >
            Net &amp; $/hr
          </button>
        </div>
      </div>

      {loading && (
        <p className="muted insights-status" aria-live="polite">
          Loading monthly trends…
        </p>
      )}

      {!loading && error && (
        <div className="insights-status">
          <LoadErrorBox
            message={error}
            onRetry={() => void loadTrends()}
            onOpenDiagnostics={onOpenDiagnostics}
          />
        </div>
      )}

      {!loading && !error && plotted.length === 0 && (
        <p className="row-sub insights-status">
          {mode === 'fuel'
            ? 'Log full-tank fill-ups across 2+ months to unlock your monthly MPG trend.'
            : 'Log shifts or expenses across 2+ months to unlock your monthly earnings trend.'}
        </p>
      )}

      {!loading && !error && plotted.length === 1 && activePoint && (
        <>
          <p className="row-sub insights-status">
            {mode === 'fuel'
              ? `1 month tracked (${formatMonthLabel(activePoint.month)}). Log a fill-up next month to plot the trend line.`
              : `1 month tracked (${formatMonthLabel(activePoint.month)}). Keep logging next month to plot the trend line.`}
          </p>
          <TrendReadout point={activePoint} mode={mode} />
        </>
      )}

      {!loading && !error && chartSeries && activePoint && (
        <>
          <div className="trends-chart-wrap">
            <svg
              viewBox={`0 0 ${chartSeries.width} ${chartSeries.height}`}
              className="trends-svg"
              role="img"
              aria-label={`Monthly ${mode === 'fuel' ? 'MPG' : 'net earnings'} trend chart`}
            >
              {chartSeries.ticks.map((tick) => (
                <g key={tick.value}>
                  <line
                    x1={chartSeries.padL}
                    y1={tick.y}
                    x2={chartSeries.width - chartSeries.padR}
                    y2={tick.y}
                    className="trends-grid-line"
                  />
                  <text
                    x={chartSeries.padL - 6}
                    y={tick.y + 4}
                    textAnchor="end"
                    className="trends-axis-label"
                  >
                    {tick.label}
                  </text>
                </g>
              ))}

              <polygon
                points={chartSeries.areaPts}
                className={mode === 'fuel' ? 'trends-area--fuel' : 'trends-area--earn'}
              />
              <polyline
                points={chartSeries.linePts}
                className={mode === 'fuel' ? 'trends-line--fuel' : 'trends-line--earn'}
              />

              {chartSeries.coords.map((coord, idx) => {
                const isActive = coord.point.month === activePoint.month;
                const showLabel =
                  isActive ||
                  idx === 0 ||
                  idx === chartSeries.coords.length - 1 ||
                  idx % chartSeries.labelStep === 0;
                return (
                  <g
                    key={coord.point.month}
                    className="trends-point"
                    role="button"
                    tabIndex={0}
                    aria-label={`Inspect ${formatMonthLabel(coord.point.month)}`}
                    onClick={() => setSelectedMonthKey(coord.point.month)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedMonthKey(coord.point.month);
                      }
                    }}
                  >
                    <circle cx={coord.x} cy={coord.y} r="16" fill="transparent" />
                    {isActive && (
                      <line
                        x1={coord.x}
                        y1={chartSeries.padT}
                        x2={coord.x}
                        y2={chartSeries.padT + chartSeries.plotH}
                        className="trends-cursor-line"
                      />
                    )}
                    <circle
                      cx={coord.x}
                      cy={coord.y}
                      r={isActive ? 6 : 4}
                      className={
                        mode === 'fuel'
                          ? `trends-dot--fuel ${isActive ? 'active' : ''}`
                          : `trends-dot--earn ${isActive ? 'active' : ''}`
                      }
                    />
                    {showLabel && (
                      <text
                        x={coord.x}
                        y={chartSeries.height - 8}
                        textAnchor="middle"
                        className={`trends-month-label ${isActive ? 'active' : ''}`}
                      >
                        {formatMonthShort(coord.point.month)}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
          <TrendReadout point={activePoint} mode={mode} />
        </>
      )}
    </section>
  );
}

function TrendReadout({
  point,
  mode,
}: {
  readonly point: MonthlyTrendPoint;
  readonly mode: TrendMode;
}) {
  const monthLabel = formatMonthShort(point.month);
  if (mode === 'fuel') {
    return (
      <div className="breakdown-grid trends-readout">
        <ReadoutItem label={`${monthLabel} MPG`} value={point.avgMpg !== null ? formatMpg(point.avgMpg) : '—'} />
        <ReadoutItem
          label="Fuel $/mi"
          value={point.fuelCostPerMile !== null ? formatFuelCostPerMile(point.fuelCostPerMile) : '—'}
        />
        <ReadoutItem
          label="Avg $/gal"
          value={point.avgPricePerGallon !== null ? `${formatCents(Math.round(point.avgPricePerGallon * 100))}/gal` : '—'}
        />
      </div>
    );
  }
  const netTone = point.netCents < 0 ? 'negative' : point.netCents > 0 ? 'positive' : '';
  return (
    <div className="breakdown-grid trends-readout">
      <ReadoutItem label={`${monthLabel} Net`} value={formatCents(point.netCents)} tone={netTone} />
      <ReadoutItem
        label="Avg $/hr"
        value={point.dollarsPerHour !== null ? `${formatCents(Math.round(point.dollarsPerHour * 100))}/hr` : '—'}
      />
      <ReadoutItem label="Miles" value={formatMiles(point.totalMiles)} />
    </div>
  );
}

function ReadoutItem({ label, value, tone = '' }: { readonly label: string; readonly value: string; readonly tone?: string }) {
  return (
    <div className="breakdown-item">
      <div className="hero-label">{label}</div>
      <div className={`breakdown-val tabular ${tone}`}>{value}</div>
    </div>
  );
}

function buildChartSeries(plotted: readonly MonthlyTrendPoint[], mode: TrendMode) {
  if (plotted.length < 2) return null;
  const width = 360;
  const height = 156;
  const padL = 44;
  const padR = 14;
  const padT = 16;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const values = plotted.map((p) => (mode === 'fuel' ? (p.avgMpg ?? 0) : p.netCents / 100));
  const minRaw = Math.min(...values);
  const maxRaw = Math.max(...values);
  const padVal = Math.max((maxRaw - minRaw) * 0.25, mode === 'fuel' ? 1 : 50);

  const yMin = mode === 'fuel' ? Math.max(0, Math.floor(minRaw - padVal)) : Math.floor((minRaw - padVal) / 50) * 50;
  const yMax = mode === 'fuel' ? Math.ceil(maxRaw + padVal) : Math.ceil((maxRaw + padVal) / 50) * 50;
  const span = Math.max(yMax - yMin, 1);
  const yMid = Math.round((yMin + yMax) / 2);

  const xAt = (idx: number) => padL + (plotW * idx) / Math.max(plotted.length - 1, 1);
  const yAt = (val: number) => padT + plotH - ((val - yMin) / span) * plotH;

  const coords = plotted.map((point, idx) => {
    const value = mode === 'fuel' ? (point.avgMpg ?? 0) : point.netCents / 100;
    return { point, x: xAt(idx), y: yAt(value) };
  });

  const linePts = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const baselineY = mode === 'earnings' && yMin < 0 && yMax > 0 ? yAt(0) : padT + plotH;
  const firstX = coords[0]?.x ?? padL;
  const lastX = coords[coords.length - 1]?.x ?? padL;
  const areaPts = `${firstX.toFixed(1)},${baselineY.toFixed(1)} ${linePts} ${lastX.toFixed(1)},${baselineY.toFixed(1)}`;

  return {
    width, height, padL, padR, padT, plotH, linePts, areaPts, coords,
    labelStep: plotted.length <= 6 ? 1 : Math.ceil(plotted.length / 6),
    ticks: [yMin, yMid, yMax].map((tick) => ({ value: tick, y: yAt(tick), label: formatAxisTick(tick, mode) })),
  };
}

function formatAxisTick(value: number, mode: TrendMode): string {
  if (mode === 'fuel') return String(Math.round(value));
  const abs = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  return abs >= 1000 ? `${sign}$${Math.round(abs / 100) / 10}k` : `${sign}$${Math.round(abs)}`;
}

function formatMonthShort(ym: string): string {
  const monthIdx = Number(ym.slice(5, 7)) - 1;
  return MONTH_SHORT_NAMES[monthIdx] ?? ym;
}

function formatMonthLabel(ym: string): string {
  return `${formatMonthShort(ym)} ${ym.slice(0, 4)}`;
}
