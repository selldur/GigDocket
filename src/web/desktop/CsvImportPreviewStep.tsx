import { useMemo, useState } from 'react';
import type {
  ExpenseCategory,
  GigPlatform,
  Vehicle,
} from '../api/types.js';
import type {
  ImportDefaults,
  ImportEntityType,
  ImportPreviewResult,
  ImportPreviewRow,
  ImportRowOverrides,
} from '../api/importTypes.js';
import { EXPENSE_CATEGORY_LABELS } from '../utils/format.js';
import { CsvImportPreviewRow } from './CsvImportPreviewRow.js';

type RowFilter = 'all' | 'ready' | 'error' | 'duplicate' | 'excluded';

const EXPENSE_CATEGORIES = Object.keys(EXPENSE_CATEGORY_LABELS) as ExpenseCategory[];

interface CsvImportPreviewStepProps {
  readonly entityType: ImportEntityType;
  readonly preview: ImportPreviewResult;
  readonly vehicles: readonly Vehicle[];
  readonly platforms: readonly GigPlatform[];
  readonly defaults: ImportDefaults;
  readonly rowOverrides: ImportRowOverrides;
  readonly excludedRowIndexes: readonly number[];
  readonly revalidating: boolean;
  readonly busy: boolean;
  readonly hasEdits: boolean;
  readonly onChangeDefaults: (next: ImportDefaults) => void;
  readonly onChangeCell: (rowIndex: number, field: string, value: string) => void;
  readonly onToggleRow: (rowIndex: number, included: boolean) => void;
  readonly onToggleRows: (rowIndexes: readonly number[], included: boolean) => void;
  readonly onResetEdits: () => void;
  readonly onBack: () => void;
  readonly onCommit: () => void;
}

function matchesFilter(row: ImportPreviewRow, filter: RowFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'excluded') return row.excluded;
  if (row.excluded) return false;
  if (filter === 'error') return row.errors.length > 0;
  if (filter === 'duplicate') return row.duplicate;
  return row.errors.length === 0 && !row.duplicate;
}

function formatMissingHint(count: number): string {
  return count > 0 ? `Fills ${count} missing` : 'All rows set';
}

/**
 * Interactive Step 3 preview table for `CsvImportWizard`.
 * Owns the bulk default override bar, status filter chips, select-all toggle,
 * and editable row container.
 */
export function CsvImportPreviewStep({
  entityType,
  preview,
  vehicles,
  platforms,
  defaults,
  rowOverrides,
  excludedRowIndexes,
  revalidating,
  busy,
  hasEdits,
  onChangeDefaults,
  onChangeCell,
  onToggleRow,
  onToggleRows,
  onResetEdits,
  onBack,
  onCommit,
}: CsvImportPreviewStepProps) {
  const [filter, setFilter] = useState<RowFilter>('all');

  const excludedSet = useMemo(() => new Set(excludedRowIndexes), [excludedRowIndexes]);
  const activePlatforms = useMemo(
    () => platforms.filter((p) => p.archivedAt === null).map((p) => p.name),
    [platforms],
  );
  const showVehicle =
    vehicles.length > 0 ||
    Boolean(defaults.vehicleId) ||
    preview.rows.some((r) => Boolean(r.effectiveValues.vehicle));

  const visibleRows = useMemo(
    () => preview.rows.filter((row) => matchesFilter(row, filter)),
    [preview.rows, filter],
  );

  const visibleIncludedCount = useMemo(
    () => visibleRows.filter((row) => !excludedSet.has(row.rowIndex)).length,
    [visibleRows, excludedSet],
  );
  const allVisibleIncluded = visibleRows.length > 0 && visibleIncludedCount === visibleRows.length;
  const someVisibleIncluded = visibleIncludedCount > 0 && !allVisibleIncluded;

  const vehicleNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const v of vehicles) map.set(v.id, v.name);
    return map;
  }, [vehicles]);

  const filters: readonly { readonly key: RowFilter; readonly label: string; readonly count: number }[] = [
    { key: 'all', label: 'All', count: preview.totalRows },
    { key: 'ready', label: 'Ready', count: preview.validCount },
    { key: 'error', label: 'Errors', count: preview.errorCount },
    { key: 'duplicate', label: 'Duplicates', count: preview.duplicateCount },
    { key: 'excluded', label: 'Excluded', count: preview.excludedCount },
  ];

  const colCount = showVehicle ? 12 : 11;

  return (
    <div className="import-body">
      <div className="import-defaults-bar" aria-label="Defaults for missing values">
        <span className="import-defaults-title">Defaults for missing values</span>
        <div className="import-defaults-controls">
          {entityType === 'shift' ? (
            <label className="import-default-field">
              <span>Platform</span>
              <input
                type="text"
                list="import-default-platforms"
                placeholder="Fallback platform…"
                value={defaults.platform ?? ''}
                onChange={(e) => onChangeDefaults({ ...defaults, platform: e.target.value })}
              />
              <small>{formatMissingHint(preview.missingCounts.platform)}</small>
            </label>
          ) : (
            <label className="import-default-field">
              <span>Category</span>
              <select
                value={defaults.category ?? ''}
                onChange={(e) => onChangeDefaults({ ...defaults, category: e.target.value })}
              >
                <option value="">— None —</option>
                {EXPENSE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>{EXPENSE_CATEGORY_LABELS[cat]}</option>
                ))}
              </select>
              <small>{formatMissingHint(preview.missingCounts.category)}</small>
            </label>
          )}

          {vehicles.length > 0 && (
            <label className="import-default-field">
              <span>Vehicle</span>
              <select
                value={defaults.vehicleId ?? ''}
                onChange={(e) => onChangeDefaults({ ...defaults, vehicleId: e.target.value || null })}
              >
                <option value="">— None —</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>{v.name}</option>
                ))}
              </select>
              <small>
                {defaults.vehicleId
                  ? `${vehicleNameById.get(defaults.vehicleId) ?? 'Default'} · ${formatMissingHint(preview.missingCounts.vehicle)}`
                  : formatMissingHint(preview.missingCounts.vehicle)}
              </small>
            </label>
          )}
        </div>
        {entityType === 'shift' && activePlatforms.length > 0 && (
          <datalist id="import-default-platforms">
            {activePlatforms.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        )}
      </div>

      <div className="import-summary-bar">
        <p className="import-summary">
          <span className="import-stat"><strong>{preview.validCount}</strong> ready</span>
          <span aria-hidden="true">·</span>
          <span className="import-stat"><strong>{preview.excludedCount}</strong> excluded</span>
          <span aria-hidden="true">·</span>
          <span className="import-stat"><strong>{preview.duplicateCount}</strong> duplicate{preview.duplicateCount === 1 ? '' : 's'}</span>
          <span aria-hidden="true">·</span>
          <span className="import-stat"><strong>{preview.errorCount}</strong> error{preview.errorCount === 1 ? '' : 's'}</span>
          <span aria-hidden="true">·</span>
          <span className="import-stat">{preview.totalRows} total</span>
          {revalidating && <span className="import-checking" role="status">Checking…</span>}
        </p>
        {hasEdits && (
          <button type="button" className="btn-ghost import-reset-btn" onClick={onResetEdits}>
            Reset edits
          </button>
        )}
      </div>

      <div className="import-filter-chips" role="group" aria-label="Filter preview rows">
        {filters.map((f) => (
          <button
            key={f.key}
            type="button"
            className={`import-filter-chip${filter === f.key ? ' is-active' : ''}`}
            aria-pressed={filter === f.key}
            onClick={() => setFilter(f.key)}
          >
            {f.label} <span className="tabular">({f.count})</span>
          </button>
        ))}
      </div>

      <div className="import-preview-table import-preview-editable" role="region" aria-label="Preview rows" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th className="col-check">
                <input
                  type="checkbox"
                  aria-label="Include all visible rows"
                  checked={allVisibleIncluded}
                  ref={(el) => { if (el) el.indeterminate = someVisibleIncluded; }}
                  disabled={visibleRows.length === 0}
                  onChange={(e) => onToggleRows(visibleRows.map((r) => r.rowIndex), e.target.checked)}
                />
              </th>
              <th className="col-row">#</th>
              <th>Date</th>
              {entityType === 'shift' ? (
                <>
                  <th>Platform</th>
                  <th>Start Odo</th>
                  <th>End Odo</th>
                  <th>Gross</th>
                  <th>Tips</th>
                  <th>Stops</th>
                </>
              ) : (
                <>
                  <th>Category</th>
                  <th>Amount</th>
                  <th>Store</th>
                  <th>Odometer</th>
                  <th>Gallons</th>
                  <th>Full</th>
                </>
              )}
              {showVehicle && <th>Vehicle</th>}
              <th>Notes</th>
              <th className="col-status">Status</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={colCount} className="import-empty-filter">
                  No rows match this filter.
                </td>
              </tr>
            ) : (
              visibleRows.map((row) => (
                <CsvImportPreviewRow
                  key={row.rowIndex}
                  entityType={entityType}
                  row={row}
                  included={!excludedSet.has(row.rowIndex)}
                  vehicles={vehicles}
                  showVehicle={showVehicle}
                  hasActivePlatforms={activePlatforms.length > 0}
                  rowOverrides={rowOverrides}
                  onChangeCell={onChangeCell}
                  onToggleRow={onToggleRow}
                />
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="import-actions">
        <button type="button" className="btn-ghost" onClick={onBack}>Back to mapping</button>
        <button
          type="button"
          className="btn-primary"
          disabled={busy || revalidating || preview.validCount === 0}
          onClick={onCommit}
        >
          {busy
            ? 'Importing…'
            : revalidating
              ? 'Checking…'
              : `Import ${preview.validCount} record${preview.validCount === 1 ? '' : 's'}`}
        </button>
      </div>
      {preview.validCount === 0 && !revalidating && (
        <p className="desk-card-note">No valid included rows to import. Fix highlighted cells, adjust defaults, or include a row.</p>
      )}
    </div>
  );
}
