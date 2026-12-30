import type { GigPlatform, ShiftSplitInput } from '../api/types.js';
import { formatCents, parseDollarsToCents } from '../utils/format.js';

/** Quick-select gig platform chips shared by live, missed, and edit shift forms. */
export const PLATFORM_CHIPS: readonly { readonly label: string; readonly value: string }[] = [
  { label: 'Uber', value: 'Uber' },
  { label: 'DoorDash', value: 'DoorDash' },
  { label: 'Instacart', value: 'Instacart' },
  { label: 'Spark', value: 'Spark' },
  { label: 'Flex', value: 'Amazon Flex' },
  { label: 'Lyft', value: 'Lyft' },
];

const MAX_SPLIT_ROWS = 10;

/** Editable draft row for one platform leg of a multi-app shift. */
export interface SplitLegDraft {
  readonly platform: string;
  readonly gross: string;
  readonly tips: string;
}

/** Validated pay result shared by Live Shift, Missed Shift, and Edit Shift forms. */
export type ValidatedShiftPay =
  | {
      readonly ok: true;
      readonly platform: string;
      readonly grossCents: number;
      readonly tipsCents: number;
      readonly splits?: readonly ShiftSplitInput[];
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

interface ShiftSplitsEditorProps {
  readonly idPrefix: string;
  readonly platform: string;
  readonly gross: string;
  readonly tips: string;
  readonly splitRows: readonly SplitLegDraft[];
  readonly showQuickChips?: boolean;
  readonly platforms?: readonly GigPlatform[];
  readonly onPlatformChange: (value: string) => void;
  readonly onGrossChange: (value: string) => void;
  readonly onTipsChange: (value: string) => void;
  readonly onSplitRowsChange: (rows: SplitLegDraft[]) => void;
}

/**
 * Validates either single-app shift pay inputs or multi-app split rows.
 * Multi-app totals are derived directly from the sum of split legs.
 */
export function validateShiftPayInput(
  platform: string,
  gross: string,
  tips: string,
  splitRows: readonly SplitLegDraft[],
): ValidatedShiftPay {
  if (splitRows.length >= 2) {
    const parsedSplits: ShiftSplitInput[] = [];
    let totalGross = 0;
    let totalTips = 0;
    const uniqueNames: string[] = [];
    const seen = new Set<string>();

    for (let i = 0; i < splitRows.length; i += 1) {
      const row = splitRows[i];
      if (!row) continue;
      const name = row.platform.trim();
      if (!name) {
        return { ok: false, error: `Enter a platform name for app #${i + 1}.` };
      }
      const legGross = parseDollarsToCents(row.gross);
      if (legGross === null) {
        return { ok: false, error: `Enter a valid gross pay amount for ${name}.` };
      }
      const legTips = row.tips.trim() === '' ? 0 : parseDollarsToCents(row.tips);
      if (legTips === null) {
        return { ok: false, error: `Enter a valid tips amount for ${name}.` };
      }
      totalGross += legGross;
      totalTips += legTips;
      const key = name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        uniqueNames.push(name);
      }
      parsedSplits.push({ platform: name, grossCents: legGross, tipsCents: legTips });
    }

    return {
      ok: true,
      platform: uniqueNames.join(' + ').slice(0, 64),
      grossCents: totalGross,
      tipsCents: totalTips,
      splits: parsedSplits,
    };
  }

  const trimmedPlatform = platform.trim();
  if (!trimmedPlatform) {
    return { ok: false, error: 'Enter a platform name.' };
  }
  const grossCents = parseDollarsToCents(gross);
  if (grossCents === null) {
    return { ok: false, error: 'Enter a valid gross pay amount (e.g. 85.00).' };
  }
  const tipsCents = tips.trim() === '' ? 0 : parseDollarsToCents(tips);
  if (tipsCents === null) {
    return { ok: false, error: 'Enter a valid tips amount or leave it blank.' };
  }
  return { ok: true, platform: trimmedPlatform, grossCents, tipsCents };
}

/**
 * Reusable single-app / multi-app shift pay editor.
 * Keeps single-app entry 1 tap by hiding split legs behind `+ Split with another app`.
 */
export function ShiftSplitsEditor({
  idPrefix,
  platform,
  gross,
  tips,
  splitRows,
  showQuickChips = true,
  platforms,
  onPlatformChange,
  onGrossChange,
  onTipsChange,
  onSplitRowsChange,
}: ShiftSplitsEditorProps) {
  const isSplitting = splitRows.length >= 2;
  const activeChips =
    platforms && platforms.some((p) => p.archivedAt === null)
      ? platforms
          .filter((p) => p.archivedAt === null)
          .map((p) => ({ label: p.name === 'Amazon Flex' ? 'Flex' : p.name, value: p.name }))
      : PLATFORM_CHIPS;

  function enableSplitMode() {
    const firstDefault = activeChips[0]?.value ?? 'Uber';
    const firstPlatform = platform.trim() || firstDefault;
    const secondCandidate = activeChips.find(
      (c) => c.value.toLowerCase() !== firstPlatform.toLowerCase(),
    )?.value;
    const secondDefault =
      secondCandidate ?? (firstPlatform.toLowerCase() === 'doordash' ? 'Uber' : 'DoorDash');
    onSplitRowsChange([
      { platform: firstPlatform, gross, tips },
      { platform: secondDefault, gross: '', tips: '' },
    ]);
  }

  function disableSplitMode() {
    const first = splitRows[0];
    if (first) {
      if (first.platform.trim()) onPlatformChange(first.platform);
      onGrossChange(first.gross);
      onTipsChange(first.tips);
    }
    onSplitRowsChange([]);
  }

  function updateRow(index: number, patch: Partial<SplitLegDraft>) {
    const next = splitRows.map((row, idx) =>
      idx === index ? { ...row, ...patch } : row,
    );
    onSplitRowsChange(next);
  }

  function addRow() {
    if (splitRows.length >= MAX_SPLIT_ROWS) return;
    onSplitRowsChange([...splitRows, { platform: '', gross: '', tips: '' }]);
  }

  function removeRow(index: number) {
    const remaining = splitRows.filter((_, idx) => idx !== index);
    if (remaining.length < 2) {
      const keep = remaining[0];
      if (keep) {
        onPlatformChange(keep.platform);
        onGrossChange(keep.gross);
        onTipsChange(keep.tips);
      }
      onSplitRowsChange([]);
      return;
    }
    onSplitRowsChange(remaining);
  }

  if (!isSplitting) {
    return (
      <>
        <div className="field">
          <label htmlFor={`${idPrefix}-platform`}>Platform</label>
          {showQuickChips && (
            <div className="chip-row" role="group" aria-label="Quick platforms">
              {activeChips.map((chip) => (
                <button
                  key={chip.value}
                  type="button"
                  aria-pressed={platform === chip.value}
                  className={`chip ${platform === chip.value ? 'active' : ''}`}
                  onClick={() => onPlatformChange(chip.value)}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          )}
          <input
            id={`${idPrefix}-platform`}
            type="text"
            required
            maxLength={64}
            value={platform}
            onChange={(e) => onPlatformChange(e.target.value)}
            placeholder="Platform name"
          />
        </div>

        <div className="form-row-2">
          <div className="field">
            <label htmlFor={`${idPrefix}-gross`}>Gross Pay ($)</label>
            <input
              id={`${idPrefix}-gross`}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              required
              placeholder="0.00"
              value={gross}
              onChange={(e) => onGrossChange(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={`${idPrefix}-tips`}>Tips ($)</label>
            <input
              id={`${idPrefix}-tips`}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              value={tips}
              onChange={(e) => onTipsChange(e.target.value)}
            />
          </div>
        </div>

        <button
          type="button"
          className="btn-ghost split-toggle-btn"
          onClick={enableSplitMode}
        >
          + Split with another app
        </button>
      </>
    );
  }

  const totalGrossCents = splitRows.reduce(
    (sum, row) => sum + (parseDollarsToCents(row.gross) ?? 0),
    0,
  );
  const totalTipsCents = splitRows.reduce(
    (sum, row) => sum + (row.tips.trim() === '' ? 0 : (parseDollarsToCents(row.tips) ?? 0)),
    0,
  );

  return (
    <div className="split-editor" role="group" aria-label="Multi-app pay splits">
      <div className="split-editor-head">
        <span className="field-label">Multi-App Pay Splits</span>
        <button
          type="button"
          className="btn-ghost split-toggle-btn"
          onClick={disableSplitMode}
        >
          Use Single App
        </button>
      </div>

      {splitRows.map((row, idx) => (
        <div className="split-leg-card" key={idx}>
          <div className="split-leg-header">
            <span className="row-sub">App #{idx + 1}</span>
            <button
              type="button"
              className="btn-ghost danger split-remove-btn"
              aria-label={`Remove app ${idx + 1}`}
              onClick={() => removeRow(idx)}
            >
              Remove
            </button>
          </div>
          <div className="field">
            <label htmlFor={`${idPrefix}-split-platform-${idx}`}>Platform</label>
            <input
              id={`${idPrefix}-split-platform-${idx}`}
              type="text"
              required
              maxLength={64}
              placeholder="e.g. DoorDash"
              value={row.platform}
              onChange={(e) => updateRow(idx, { platform: e.target.value })}
            />
          </div>
          <div className="form-row-2">
            <div className="field">
              <label htmlFor={`${idPrefix}-split-gross-${idx}`}>Gross ($)</label>
              <input
                id={`${idPrefix}-split-gross-${idx}`}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                required
                placeholder="0.00"
                value={row.gross}
                onChange={(e) => updateRow(idx, { gross: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor={`${idPrefix}-split-tips-${idx}`}>Tips ($)</label>
              <input
                id={`${idPrefix}-split-tips-${idx}`}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                value={row.tips}
                onChange={(e) => updateRow(idx, { tips: e.target.value })}
              />
            </div>
          </div>
        </div>
      ))}

      {splitRows.length < MAX_SPLIT_ROWS && (
        <button
          type="button"
          className="btn-secondary btn-block"
          onClick={addRow}
        >
          + Add App
        </button>
      )}

      <div className="split-total-bar tabular" aria-live="polite">
        <span className="row-sub">Shift Total (auto-summed)</span>
        <span className="positive">
          {formatCents(totalGrossCents + totalTipsCents)} ({formatCents(totalGrossCents)} + {formatCents(totalTipsCents)} tips)
        </span>
      </div>
    </div>
  );
}
