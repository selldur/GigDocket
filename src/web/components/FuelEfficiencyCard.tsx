import type { FuelEconomySummary } from '../api/types.js';
import {
  formatCents,
  formatFuelCostPerMile,
  formatGallons,
  formatMiles,
  formatMpg,
} from '../utils/format.js';

interface FuelEfficiencyCardProps {
  readonly fuel: FuelEconomySummary;
}

/** Displays period fuel MPG, fuel cost per mile, average price/gal, and last-tank delta. */
export function FuelEfficiencyCard({ fuel }: FuelEfficiencyCardProps) {
  if (fuel.fillUpCount === 0) {
    return (
      <section className="surface" aria-label="Fuel Efficiency">
        <div className="row-title">Fuel Efficiency</div>
        <div className="row-sub">
          Log 2 full Fuel expenses with odometer readings to track real MPG and
          fuel $/mi.
        </div>
      </section>
    );
  }

  if (fuel.intervalCount === 0) {
    const partialOnly = fuel.fullTankCount === 0;
    const priceSuffix =
      fuel.avgPricePerGallon !== null
        ? ` · ${formatCents(Math.round(fuel.avgPricePerGallon * 100))}/gal`
        : '';

    return (
      <section className="surface" aria-label="Fuel Efficiency">
        <div className="fuel-header">
          <div>
            <div className="row-title">Fuel Efficiency</div>
            <div className="row-sub tabular">
              {fuel.fillUpCount}{' '}
              {fuel.fillUpCount === 1 ? 'fill-up' : 'fill-ups'} logged
            </div>
          </div>
        </div>
        <div className="fuel-footnote">
          {partialOnly
            ? `Partial top-off logged (${formatCents(fuel.totalFuelCents)}${priceSuffix}). Fill to full next time to start tracking MPG.`
            : `${fuel.fullTankCount} full fill-up logged (${formatCents(fuel.totalFuelCents)}${priceSuffix}). Log 1 more full tank with odometer to unlock real MPG and fuel $/mi.`}
        </div>
      </section>
    );
  }

  const partialSuffix =
    fuel.partialCount > 0 ? ` (${fuel.partialCount} partial)` : '';
  const deltaBadge = formatDeltaBadge(fuel.lastTankDeltaMpg);

  return (
    <section className="surface" aria-label="Fuel Efficiency">
      <div className="fuel-header">
        <div>
          <div className="row-title">Fuel Efficiency</div>
          <div className="row-sub tabular">
            {fuel.fillUpCount}{' '}
            {fuel.fillUpCount === 1 ? 'fill-up' : 'fill-ups'}
            {partialSuffix} · {formatMiles(fuel.trackedMiles)} mi ·{' '}
            {formatGallons(fuel.totalGallons)} gal
          </div>
        </div>
        {deltaBadge && (
          <span className={`fuel-delta tabular ${deltaBadge.tone}`}>
            {deltaBadge.label}
          </span>
        )}
      </div>

      <div className="breakdown-grid">
        <div className="breakdown-item">
          <div className="hero-label">Avg MPG</div>
          <div className="breakdown-val tabular">
            {fuel.avgMpg === null ? '—' : formatMpg(fuel.avgMpg)}
          </div>
        </div>
        <div className="breakdown-item">
          <div className="hero-label">Fuel $/mi</div>
          <div className="breakdown-val tabular">
            {fuel.fuelCostPerMile === null
              ? '—'
              : formatFuelCostPerMile(fuel.fuelCostPerMile)}
          </div>
        </div>
        <div className="breakdown-item">
          <div className="hero-label">Avg $/gal</div>
          <div className="breakdown-val tabular">
            {fuel.avgPricePerGallon === null
              ? '—'
              : `${formatCents(Math.round(fuel.avgPricePerGallon * 100))}/gal`}
          </div>
        </div>
      </div>

      <div className="fuel-footnote tabular">
        <span>
          {fuel.pendingPartialCount > 0
            ? `${fuel.pendingPartialCount} partial ${fuel.pendingPartialCount === 1 ? 'top-off' : 'top-offs'} pending next full tank`
            : fuel.lastTankMpg !== null && fuel.lastTankCostPerMile !== null
              ? `Last tank: ${formatMpg(fuel.lastTankMpg)} (${formatFuelCostPerMile(fuel.lastTankCostPerMile)})`
              : ''}
        </span>
        <span>Total fuel: {formatCents(fuel.totalFuelCents)}</span>
      </div>
    </section>
  );
}

function formatDeltaBadge(
  deltaMpg: number | null,
): { readonly label: string; readonly tone: 'positive' | 'negative' | '' } | null {
  if (deltaMpg === null) return null;
  if (deltaMpg > 0) {
    return {
      label: `▲ +${deltaMpg.toFixed(1)} MPG last tank`,
      tone: 'positive',
    };
  }
  if (deltaMpg < 0) {
    return {
      label: `▼ −${Math.abs(deltaMpg).toFixed(1)} MPG last tank`,
      tone: 'negative',
    };
  }
  return {
    label: '• 0.0 MPG last tank',
    tone: '',
  };
}
