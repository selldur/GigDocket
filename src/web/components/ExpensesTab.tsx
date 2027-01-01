import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { computeFuelEconomy } from '../../core/fuel.js';
import { api, ApiError } from '../api/client.js';
import type {
  ActiveShift,
  CurrentOdometersSummary,
  EditTarget,
  Expense,
  ExpenseCategory,
  FuelFillupInterval,
  MaintenanceEvent,
  MaintenanceStatus,
  ToastPayload,
  Vehicle,
} from '../api/types.js';
import { EXPENSE_CATEGORY_LABELS } from '../utils/format.js';
import { loadCachedPreferences } from '../utils/goalPreferences.js';
import { EditEntrySheet } from './EditEntrySheet.js';
import { ExpenseHistoryList } from './ExpenseHistoryList.js';
import { ExpenseLogForm } from './ExpenseLogForm.js';
import { LiveShiftPill } from './LiveShiftPill.js';
import { MaintenanceCard } from './MaintenanceCard.js';
import { CsvImportMobileNotice } from '../mobile/CsvImportMobileNotice.js';

const PAGE_SIZE = 25;
const SEARCH_DEBOUNCE_MS = 250;

interface ExpensesTabProps {
  readonly userId: string;
  readonly refreshToken: number;
  readonly activeShift: ActiveShift | null;
  readonly vehicles: readonly Vehicle[];
  readonly maintenanceEvents: readonly MaintenanceEvent[];
  readonly maintenanceStatuses: readonly MaintenanceStatus[];
  readonly currentOdometers: CurrentOdometersSummary;
  readonly onGoToShifts: () => void;
  readonly onChanged: (payload: string | ToastPayload) => void;
  readonly onQueuedOffline: (message: string) => Promise<void>;
  readonly onOpenDiagnostics: () => void;
}

/** Expenses tab coordinating LiveShiftPill, logging, history filters, undo delete, and editing. */
export function ExpensesTab({
  userId,
  refreshToken,
  activeShift,
  vehicles,
  maintenanceEvents,
  maintenanceStatuses,
  currentOdometers,
  onGoToShifts,
  onChanged,
  onQueuedOffline,
  onOpenDiagnostics,
}: ExpensesTabProps) {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [fuelAnchorExpenses, setFuelAnchorExpenses] = useState<readonly Expense[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [filteredTotalCents, setFilteredTotalCents] = useState(0);
  const [knownStores, setKnownStores] = useState<string[]>([]);
  const [knownLocations, setKnownLocations] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditTarget | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<ExpenseCategory | ''>('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const requestSeqRef = useRef(0);
  const pendingDeleteRef = useRef<{ expense: Expense; timerId: number } | null>(null);

  const dateError =
    fromDate && toDate && fromDate > toDate
      ? '"From" date must be on or before "To" date.'
      : null;

  const hasActiveFilters =
    searchInput.trim().length > 0 ||
    categoryFilter.length > 0 ||
    fromDate.length > 0 ||
    toDate.length > 0;

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === debouncedSearch) return;
    const timer = window.setTimeout(() => setDebouncedSearch(trimmed), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput, debouncedSearch]);

  const commitPendingDelete = useCallback(() => {
    const pending = pendingDeleteRef.current;
    if (!pending) return;
    window.clearTimeout(pending.timerId);
    pendingDeleteRef.current = null;
    void api.deleteExpense(pending.expense.id).catch(() => {
      // Best-effort commit on flush/unmount.
    });
  }, []);

  const fetchExpenses = useCallback(
    async (offset: number, append: boolean) => {
      if (dateError) return;
      const seq = requestSeqRef.current + 1;
      requestSeqRef.current = seq;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setLoadError(null);

      try {
        const res = await api.listExpenses({
          limit: PAGE_SIZE,
          offset,
          ...(fromDate ? { from: fromDate } : {}),
          ...(toDate ? { to: toDate } : {}),
          ...(categoryFilter ? { category: categoryFilter } : {}),
          ...(debouncedSearch ? { q: debouncedSearch } : {}),
        });
        if (requestSeqRef.current !== seq) return;
        setExpenses((prev) => (append ? [...prev, ...res.expenses] : res.expenses));
        setFuelAnchorExpenses(res.fuelAnchorExpenses ?? []);
        setTotalCount(res.totalCount);
        setHasMore(res.hasMore);
        setNextOffset(res.nextOffset);
        setFilteredTotalCents(res.filteredTotals.totalAmountCents);

        if (!append && !fromDate && !toDate && !categoryFilter && !debouncedSearch) {
          setKnownStores(collectUniqueValues(res.expenses, (e) => e.store));
          setKnownLocations(collectUniqueValues(res.expenses, (e) => e.location));
        }
      } catch (err) {
        if (requestSeqRef.current !== seq) return;
        setLoadError(err instanceof ApiError ? err.message : 'Unable to load expenses.');
      } finally {
        if (requestSeqRef.current === seq) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [dateError, fromDate, toDate, categoryFilter, debouncedSearch],
  );

  useEffect(() => {
    void fetchExpenses(0, false);
  }, [fetchExpenses, refreshToken]);

  useEffect(() => {
    return () => commitPendingDelete();
  }, [commitPendingDelete]);

  const shouldComputeMpg =
    debouncedSearch.length === 0 && (categoryFilter === '' || categoryFilter === 'fuel');

  const fuelIntervals = useMemo(() => {
    if (!shouldComputeMpg) return new Map<string, FuelFillupInterval>();
    return computeFuelEconomy(expenses, fuelAnchorExpenses).intervalsByExpenseId;
  }, [expenses, fuelAnchorExpenses, shouldComputeMpg]);

  const weekStartDay = loadCachedPreferences(userId).weekStartDay;

  function handleClearAll() {
    setSearchInput('');
    setDebouncedSearch('');
    setCategoryFilter('');
    setFromDate('');
    setToDate('');
  }

  function handleDeleteWithUndo(expense: Expense) {
    commitPendingDelete();
    const applyLocalRestore = () => {
      setExpenses((prev) =>
        prev.some((item) => item.id === expense.id) ? prev : [expense, ...prev],
      );
      setTotalCount((n) => n + 1);
      setFilteredTotalCents((prev) => prev + expense.amountCents);
    };

    setExpenses((prev) => prev.filter((item) => item.id !== expense.id));
    setTotalCount((n) => Math.max(0, n - 1));
    setFilteredTotalCents((prev) => Math.max(0, prev - expense.amountCents));

    const timerId = window.setTimeout(() => {
      pendingDeleteRef.current = null;
      void api
        .deleteExpense(expense.id)
        .then(() => onChanged('Expense deleted.'))
        .catch((err) => {
          applyLocalRestore();
          onChanged(err instanceof ApiError ? err.message : 'Could not delete expense.');
        });
    }, 5000);

    pendingDeleteRef.current = { expense, timerId };
    onChanged({
      message: `${EXPENSE_CATEGORY_LABELS[expense.category]} expense removed.`,
      actionLabel: 'Undo',
      onAction: () => {
        const pending = pendingDeleteRef.current;
        if (!pending || pending.expense.id !== expense.id) return;
        window.clearTimeout(pending.timerId);
        pendingDeleteRef.current = null;
        applyLocalRestore();
      },
    });
  }

  const mpgPausedNote =
    debouncedSearch.length > 0
      ? 'Per-row MPG is paused during text search to avoid pairing non-consecutive fill-ups.'
      : null;

  return (
    <>
      {activeShift && (
        <LiveShiftPill activeShift={activeShift} onEndShift={onGoToShifts} />
      )}

      <CsvImportMobileNotice entityType="expense" />

      <ExpenseLogForm
        userId={userId}
        vehicles={vehicles}
        storeSuggestions={knownStores}
        locationSuggestions={knownLocations}
        onSaved={async (message) => {
          await fetchExpenses(0, false);
          onChanged(message);
        }}
        onQueuedOffline={onQueuedOffline}
      />

      <MaintenanceCard
        events={maintenanceEvents}
        statuses={maintenanceStatuses}
        vehicles={vehicles}
        currentOdometers={currentOdometers}
        onChanged={(message) => onChanged(message)}
      />

      <ExpenseHistoryList
        expenses={expenses}
        vehicles={vehicles}
        fuelIntervals={fuelIntervals}
        totalCount={totalCount}
        filteredTotalCents={filteredTotalCents}
        hasMore={hasMore && nextOffset !== null}
        loading={loading}
        loadingMore={loadingMore}
        loadError={loadError}
        searchInput={searchInput}
        categoryFilter={categoryFilter}
        fromDate={fromDate}
        toDate={toDate}
        dateError={dateError}
        hasActiveFilters={hasActiveFilters}
        mpgPausedNote={mpgPausedNote}
        weekStartDay={weekStartDay}
        onSearchChange={setSearchInput}
        onCategoryChange={setCategoryFilter}
        onFromDateChange={setFromDate}
        onToDateChange={setToDate}
        onApplyDatePreset={(from, to) => {
          setFromDate(from);
          setToDate(to);
        }}
        onClearAll={handleClearAll}
        onRetry={() => void fetchExpenses(0, false)}
        onLoadMore={() => {
          if (nextOffset !== null) void fetchExpenses(nextOffset, true);
        }}
        onEdit={(expense) => setEditing({ kind: 'expense', expense })}
        onDelete={handleDeleteWithUndo}
        onOpenDiagnostics={onOpenDiagnostics}
      />

      <EditEntrySheet
        target={editing}
        vehicles={vehicles}
        onClose={() => setEditing(null)}
        onExpenseUpdated={(updatedExpense) => {
          setExpenses((prev) =>
            prev.map((ex) => (ex.id === updatedExpense.id ? updatedExpense : ex)),
          );
          setEditing({ kind: 'expense', expense: updatedExpense });
        }}
        onSaved={(updated) => {
          if (updated.kind === 'expense') {
            onChanged('Expense updated.');
            void fetchExpenses(0, false);
          }
          setEditing(null);
        }}
      />
    </>
  );
}

function collectUniqueValues(
  items: readonly Expense[],
  pick: (expense: Expense) => string,
): string[] {
  const seen = new Set<string>();
  for (const item of items) {
    const val = pick(item).trim();
    if (val.length > 0) {
      seen.add(val);
      if (seen.size >= 25) break;
    }
  }
  return [...seen];
}
