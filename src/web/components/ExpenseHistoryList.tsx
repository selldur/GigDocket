import { EXPENSE_CATEGORIES } from '../../core/validation.js';
import type {
  Expense,
  ExpenseCategory,
  FuelFillupInterval,
  Vehicle,
  WeekStartDay,
} from '../api/types.js';
import {
  EXPENSE_CATEGORY_LABELS,
  formatCents,
  formatFuelCostPerMile,
  formatGallons,
  formatMpg,
  formatPricePerGallon,
} from '../utils/format.js';
import { HistoryFilterBar } from './HistoryFilterBar.js';
import {
  EditIcon,
  EmptyRoadIllustration,
  ReceiptIcon,
  TrashIcon,
} from './Icons.js';
import { LoadErrorBox } from './LoadErrorBox.js';

const CATEGORY_OPTIONS = EXPENSE_CATEGORIES.map((category) => ({
  label: EXPENSE_CATEGORY_LABELS[category],
  value: category,
}));

interface ExpenseHistoryListProps {
  readonly expenses: readonly Expense[];
  readonly vehicles: readonly Vehicle[];
  readonly fuelIntervals: ReadonlyMap<string, FuelFillupInterval>;
  readonly totalCount: number;
  readonly filteredTotalCents: number;
  readonly hasMore: boolean;
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly loadError: string | null;
  readonly searchInput: string;
  readonly categoryFilter: ExpenseCategory | '';
  readonly fromDate: string;
  readonly toDate: string;
  readonly dateError: string | null;
  readonly hasActiveFilters: boolean;
  readonly mpgPausedNote: string | null;
  readonly weekStartDay: WeekStartDay;
  readonly onSearchChange: (next: string) => void;
  readonly onCategoryChange: (next: ExpenseCategory | '') => void;
  readonly onFromDateChange: (next: string) => void;
  readonly onToDateChange: (next: string) => void;
  readonly onApplyDatePreset: (from: string, to: string) => void;
  readonly onClearAll: () => void;
  readonly onRetry: () => void;
  readonly onLoadMore: () => void;
  readonly onEdit: (expense: Expense) => void;
  readonly onDelete: (expense: Expense) => void;
  readonly onOpenDiagnostics: () => void;
}

/** Presentational Expense History list with filter bar, MPG rows, and 4-state UI. */
export function ExpenseHistoryList({
  expenses,
  vehicles,
  fuelIntervals,
  totalCount,
  filteredTotalCents,
  hasMore,
  loading,
  loadingMore,
  loadError,
  searchInput,
  categoryFilter,
  fromDate,
  toDate,
  dateError,
  hasActiveFilters,
  mpgPausedNote,
  weekStartDay,
  onSearchChange,
  onCategoryChange,
  onFromDateChange,
  onToDateChange,
  onApplyDatePreset,
  onClearAll,
  onRetry,
  onLoadMore,
  onEdit,
  onDelete,
  onOpenDiagnostics,
}: ExpenseHistoryListProps) {
  const remaining = Math.max(0, totalCount - expenses.length);
  const showVehicleLabels = vehicles.filter((v) => v.archivedAt === null).length >= 2;
  const vehicleNames = new Map<string, string>();
  if (showVehicleLabels) {
    for (const v of vehicles) vehicleNames.set(v.id, v.name);
  }

  return (
    <div>
      <div className="history-section-head">
        <h2 className="section-title">Expense History</h2>
      </div>

      <HistoryFilterBar
        searchValue={searchInput}
        searchPlaceholder="Search store, location, or notes…"
        searchLabel="Search expenses"
        selectLabel="Category"
        selectAllLabel="All Categories"
        selectValue={categoryFilter}
        selectOptions={CATEGORY_OPTIONS}
        fromDate={fromDate}
        toDate={toDate}
        dateError={dateError}
        hasActiveFilters={hasActiveFilters}
        totalCount={totalCount}
        matchNounSingular="expense"
        matchNounPlural="expenses"
        totalsSummaryText={`−${formatCents(filteredTotalCents)}`}
        totalsTone="negative"
        totalsNote={mpgPausedNote}
        weekStartDay={weekStartDay}
        onSearchChange={onSearchChange}
        onSelectChange={(val) => onCategoryChange(val as ExpenseCategory | '')}
        onFromDateChange={onFromDateChange}
        onToDateChange={onToDateChange}
        onApplyDatePreset={onApplyDatePreset}
        onClearAll={onClearAll}
      />

      {loading && (
        <section className="surface state-box">
          <p className="muted" style={{ margin: 0 }}>Loading expenses…</p>
        </section>
      )}

      {!loading && loadError && (
        <LoadErrorBox
          message={loadError}
          onRetry={onRetry}
          onOpenDiagnostics={onOpenDiagnostics}
        />
      )}

      {!loading && !loadError && expenses.length === 0 && (
        <section className="surface state-box">
          <EmptyRoadIllustration />
          {hasActiveFilters ? (
            <>
              <div style={{ fontWeight: 600 }}>No matching expenses</div>
              <p className="muted" style={{ margin: 0 }}>
                Adjust your category, date range, or search query to see expenses.
              </p>
              <button type="button" className="btn-secondary" onClick={onClearAll}>
                Clear Filters
              </button>
            </>
          ) : (
            <p className="muted" style={{ margin: 0 }}>
              No expenses logged yet. Add fuel, parking, or maintenance above.
            </p>
          )}
        </section>
      )}

      {!loading && !loadError && expenses.length > 0 && (
        <>
          <div className="list-group">
            {expenses.map((expense) => (
              <div className="list-row" key={expense.id}>
                <div className="row-main">
                  <div className="row-title">
                    {EXPENSE_CATEGORY_LABELS[expense.category]}
                    {expense.store ? ` · ${expense.store}` : ''}
                    {expense.receipt && (
                      <span
                        className="receipt-indicator"
                        title="Receipt attached"
                        aria-label="Receipt attached"
                      >
                        <ReceiptIcon />
                      </span>
                    )}
                  </div>
                  <div className="row-sub">
                    {formatExpenseSubtitle(
                      expense,
                      fuelIntervals.get(expense.id),
                      showVehicleLabels && expense.vehicleId ? vehicleNames.get(expense.vehicleId) : undefined,
                    )}
                  </div>
                </div>
                <div className="row-amount negative tabular">
                  −{formatCents(expense.amountCents)}
                </div>
                <button
                  type="button"
                  className="btn-ghost"
                  aria-label={`Edit ${EXPENSE_CATEGORY_LABELS[expense.category]} expense on ${expense.expenseDate}`}
                  title="Edit expense"
                  onClick={() => onEdit(expense)}
                >
                  <EditIcon />
                </button>
                <button
                  type="button"
                  className="btn-ghost danger"
                  aria-label={`Delete ${EXPENSE_CATEGORY_LABELS[expense.category]} expense on ${expense.expenseDate}`}
                  title="Delete expense"
                  onClick={() => onDelete(expense)}
                >
                  <TrashIcon />
                </button>
              </div>
            ))}
          </div>

          {hasMore && (
            <button
              type="button"
              className="btn-secondary btn-block history-load-more"
              disabled={loadingMore}
              onClick={onLoadMore}
            >
              {loadingMore ? 'Loading…' : `Load More (${remaining} remaining)`}
            </button>
          )}
        </>
      )}
    </div>
  );
}

function formatExpenseSubtitle(
  expense: Expense,
  interval?: FuelFillupInterval,
  vehicleName?: string,
): string {
  const fuelPrice =
    expense.category === 'fuel' && expense.fuelGallons !== null
      ? formatPricePerGallon(expense.amountCents, expense.fuelGallons)
      : null;
  const fuelPart =
    expense.category === 'fuel' && expense.fuelGallons !== null
      ? `${formatGallons(expense.fuelGallons)} gal${fuelPrice ? ` (${fuelPrice})` : ''}`
      : '';
  const economyPart = interval
    ? `${formatMpg(interval.mpg)} · ${formatFuelCostPerMile(interval.costPerMile)}`
    : expense.category === 'fuel' && expense.isFullTank === false
      ? 'Partial'
      : '';

  return [
    expense.expenseDate,
    vehicleName ?? '',
    expense.location,
    expense.odometer !== null ? `Odo ${expense.odometer}` : '',
    fuelPart,
    economyPart,
    expense.notes,
  ]
    .filter((part) => part.length > 0)
    .join(' · ');
}
