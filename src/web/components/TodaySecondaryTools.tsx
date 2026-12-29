import { useState } from 'react';
import type {
  UpdatePreferencesInput,
  UserPreferences,
} from '../api/types.js';
import {
  computeIrsDeductionCents,
  formatCents,
  formatMiles,
  parseDollarsToCents,
} from '../utils/format.js';
import { CollapsibleRow } from './CollapsibleRow.js';
import {
  buildEarningsGoalSummary,
  EarningsGoalSettingsCard,
} from './EarningsGoalSettingsCard.js';
import { TaxExportCard } from './TaxExportCard.js';

interface TodaySecondaryToolsProps {
  readonly totalMiles: number;
  readonly refreshToken: number;
  readonly hasPrimaryActionAbove: boolean;
  readonly irsEnabled: boolean;
  readonly irsRateCents: number;
  readonly preferences: UserPreferences;
  readonly onToggleIrs: (enabled: boolean) => void;
  readonly onChangeIrsRate: (rateCents: number) => void;
  readonly onUpdatePreferences: (patch: UpdatePreferencesInput) => void;
  readonly onShowToast: (message: string) => void;
}

/**
 * Inset grouped collapsible rows for secondary Today tools:
 * Earnings Goals, Est. IRS Mileage Deduction, and Tax Export.
 */
export function TodaySecondaryTools({
  totalMiles,
  refreshToken,
  hasPrimaryActionAbove,
  irsEnabled,
  irsRateCents,
  preferences,
  onToggleIrs,
  onChangeIrsRate,
  onUpdatePreferences,
  onShowToast,
}: TodaySecondaryToolsProps) {
  const [irsRateInput, setIrsRateInput] = useState(() =>
    (irsRateCents / 100).toFixed(2),
  );

  const irsDeductionCents = computeIrsDeductionCents(totalMiles, irsRateCents);
  const irsSummary = irsEnabled
    ? `${formatCents(irsDeductionCents)} (${formatCents(irsRateCents)}/mi)`
    : 'Off';

  function handleRateChange(raw: string) {
    setIrsRateInput(raw);
    const cents = parseDollarsToCents(raw);
    if (cents !== null && cents > 0 && cents <= 500) {
      onChangeIrsRate(cents);
    }
  }

  return (
    <section aria-label="Tools & Settings">
      <h2 className="section-title">Tools</h2>
      <div className="tools-stack">
        <CollapsibleRow
          title="Earnings Goals"
          subtitle={buildEarningsGoalSummary(preferences)}
        >
          <EarningsGoalSettingsCard
            preferences={preferences}
            onUpdate={onUpdatePreferences}
            embedded
          />
        </CollapsibleRow>

        <CollapsibleRow
          title="Est. IRS Mileage Deduction"
          subtitle={irsSummary}
        >
          <div className="irs-row">
            <div>
              <div className="row-title">Show Estimate</div>
              <div className="row-sub tabular">
                {irsEnabled
                  ? `${formatMiles(totalMiles)} mi × ${formatCents(irsRateCents)}/mi = ${formatCents(irsDeductionCents)}`
                  : 'Optional tax estimate (off by default)'}
              </div>
            </div>
            <label
              className="ios-switch"
              aria-label="Enable IRS mileage deduction estimate"
            >
              <input
                type="checkbox"
                checked={irsEnabled}
                onChange={(e) => onToggleIrs(e.target.checked)}
              />
              <span className="ios-switch-track" aria-hidden="true" />
            </label>
          </div>

          {irsEnabled && (
            <div
              className="irs-row"
              style={{
                marginTop: 10,
                paddingTop: 10,
                borderTop: 'var(--hairline-width) solid var(--hairline)',
              }}
            >
              <label className="row-sub" htmlFor="irs-rate-input">
                Standard rate ($/mi)
              </label>
              <input
                id="irs-rate-input"
                className="irs-rate-input tabular"
                type="text"
                inputMode="decimal"
                value={irsRateInput}
                onChange={(e) => handleRateChange(e.target.value)}
              />
            </div>
          )}
        </CollapsibleRow>

        <CollapsibleRow
          title="Tax Export"
          subtitle="CSVs & receipt archive"
        >
          <TaxExportCard
            refreshToken={refreshToken}
            irsRateCents={irsRateCents}
            hasPrimaryActionAbove={hasPrimaryActionAbove}
            onShowToast={onShowToast}
            embedded
          />
        </CollapsibleRow>
      </div>
    </section>
  );
}
