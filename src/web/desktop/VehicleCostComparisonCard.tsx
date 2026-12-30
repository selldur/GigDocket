import type { VehicleCostComparison } from '../../core/desktopInsights.js';
import { formatCents, formatMiles } from '../utils/format.js';

interface VehicleCostComparisonCardProps {
  readonly data: VehicleCostComparison;
  readonly onChangeIrsRate: (rateCents: number) => void;
}

/**
 * Compares actual vehicle expenses (`fuel`, `maintenance`, `parking_tolls`, `insurance`)
 * per mile against the IRS standard mileage deduction.
 */
export function VehicleCostComparisonCard({
  data,
  onChangeIrsRate,
}: VehicleCostComparisonCardProps) {
  const maxTotal = Math.max(data.irsDeductionCents, data.actualVehicleCostCents, 1);
  const irsPct = Math.round((data.irsDeductionCents / maxTotal) * 100);
  const actualPct = Math.round((data.actualVehicleCostCents / maxTotal) * 100);

  const badgeText =
    data.recommendedMethod === 'irs'
      ? `IRS Standard saves ${formatCents(data.deltaCents)}`
      : data.recommendedMethod === 'actual'
        ? `Actual Costs save ${formatCents(Math.abs(data.deltaCents))}`
        : 'Methods are tied';

  return (
    <section className="surface">
      <div className="desk-card-head">
        <div>
          <h3 className="desk-card-title">Actual Vehicle Cost vs. IRS Standard</h3>
          <p className="desk-card-note tabular">
            {formatMiles(data.totalMiles)} mi · {data.vehicleExpenseCount} vehicle{' '}
            {data.vehicleExpenseCount === 1 ? 'expense' : 'expenses'}
          </p>
        </div>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600 }}>
          <span className="muted">¢/mi</span>
          <input
            type="number"
            min={1}
            max={500}
            step={1}
            className="irs-rate-input"
            aria-label="IRS mileage rate in cents per mile"
            value={data.irsRateCents}
            onChange={(e) => {
              const parsed = Math.round(Number(e.target.value));
              if (Number.isInteger(parsed) && parsed > 0 && parsed <= 500) {
                onChangeIrsRate(parsed);
              }
            }}
          />
        </label>
      </div>

      <div className="cost-compare-rows">
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
            <span>
              <strong>IRS Standard</strong> ({formatCents(data.irsRateCents)}/mi)
            </span>
            <span className="tabular" style={{ fontWeight: 700 }}>
              {formatCents(data.irsDeductionCents)}
            </span>
          </div>
          <div className="cost-bar-track" aria-hidden="true">
            <div className="cost-bar-fill" style={{ width: `${irsPct}%` }} />
          </div>
        </div>

        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
            <span>
              <strong>Actual Vehicle</strong> (
              {data.actualCostPerMile === null
                ? '—'
                : `${formatCents(Math.round(data.actualCostPerMile * 100))}/mi`}
              )
            </span>
            <span className="tabular" style={{ fontWeight: 700 }}>
              {formatCents(data.actualVehicleCostCents)}
            </span>
          </div>
          <div className="cost-bar-track" aria-hidden="true">
            <div className="cost-bar-fill actual" style={{ width: `${actualPct}%` }} />
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', paddingTop: 4 }}>
          <span className="cost-summary-pill tabular">{badgeText}</span>
          {data.nonVehicleExpenseCents > 0 && (
            <span className="muted tabular" style={{ fontSize: 12 }}>
              +{formatCents(data.nonVehicleExpenseCents)} non-vehicle
            </span>
          )}
        </div>
      </div>

      <p className="muted" style={{ margin: '10px 0 0', fontSize: 11 }}>
        Informational comparison only — confirm deduction method with a tax professional.
      </p>
    </section>
  );
}
