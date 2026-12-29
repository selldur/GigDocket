import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type {
  EditTarget,
  Shift,
  ShiftFilteredTotals,
  ToastPayload,
  Vehicle,
} from '../api/types.js';
import {
  formatCents,
  formatDuration,
  formatMiles,
  formatShiftSplitsSummary,
} from '../utils/format.js';
import { loadCachedPreferences } from '../utils/goalPreferences.js';
import { EditEntrySheet } from './EditEntrySheet.js';
import { HistoryFilterBar } from './HistoryFilterBar.js';
import { EditIcon, EmptyRoadIllustration, TrashIcon } from './Icons.js';
import { LoadErrorBox } from './LoadErrorBox.js';

const PAGE_SIZE = 25;
const SEARCH_DEBOUNCE_MS = 250;

interface ShiftHistorySectionProps {
  readonly userId: string;
  readonly refreshToken: number;
  readonly reloadKey: number;
  readonly vehicles: readonly Vehicle[];
  readonly onChanged: (payload: string | ToastPayload) => void;
  readonly onOpenDiagnostics: () => void;
}

/** Paginated, searchable, filterable Shift History list with Undo delete and Edit sheet. */
export function ShiftHistorySection({
  userId,
  refreshToken,
  reloadKey,
  vehicles,
  onChanged,
  onOpenDiagnostics,
}: ShiftHistorySectionProps) {
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [filteredTotals, setFilteredTotals] = useState<ShiftFilteredTotals>({
    totalIncomeCents: 0,
    totalMiles: 0,
  });
  const [availablePlatforms, setAvailablePlatforms] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditTarget | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [platformFilter, setPlatformFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const requestSeqRef = useRef(0);
  const pendingDeleteRef = useRef<{ shift: Shift; timerId: number } | null>(null);

  const dateError =
    fromDate && toDate && fromDate > toDate
      ? '"From" date must be on or before "To" date.'
      : null;

  const hasActiveFilters =
    searchInput.trim().length > 0 ||
    platformFilter.length > 0 ||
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
    void api.deleteShift(pending.shift.id).catch(() => {
      // Best-effort commit on flush/unmount.
    });
  }, []);

  useEffect(() => {
    return () => commitPendingDelete();
  }, [commitPendingDelete]);

  const fetchPage = useCallback(
    async (offset: number, append: boolean) => {
      if (dateError) return;
      const seq = requestSeqRef.current + 1;
      requestSeqRef.current = seq;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setLoadError(null);

      try {
        const res = await api.listShifts({
          limit: PAGE_SIZE,
          offset,
          ...(fromDate ? { from: fromDate } : {}),
          ...(toDate ? { to: toDate } : {}),
          ...(platformFilter ? { platform: platformFilter } : {}),
          ...(debouncedSearch ? { q: debouncedSearch } : {}),
        });
        if (requestSeqRef.current !== seq) return;
        setShifts((prev) => (append ? [...prev, ...res.shifts] : res.shifts));
        setTotalCount(res.totalCount);
        setHasMore(res.hasMore);
        setNextOffset(res.nextOffset);
        setFilteredTotals(res.filteredTotals);
        setAvailablePlatforms(res.availablePlatforms);
      } catch (err) {
        if (requestSeqRef.current !== seq) return;
        setLoadError(err instanceof ApiError ? err.message : 'Unable to load shifts.');
      } finally {
        if (requestSeqRef.current === seq) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [dateError, fromDate, toDate, platformFilter, debouncedSearch],
  );

  useEffect(() => {
    void fetchPage(0, false);
  }, [fetchPage, refreshToken, reloadKey]);

  const platformOptions = useMemo(() => {
    const options = availablePlatforms.map((name) => ({ label: name, value: name }));
    if (
      platformFilter &&
      !availablePlatforms.some((name) => name.toLowerCase() === platformFilter.toLowerCase())
    ) {
      options.unshift({ label: platformFilter, value: platformFilter });
    }
    return options;
  }, [availablePlatforms, platformFilter]);

  function handleClearAll() {
    setSearchInput('');
    setDebouncedSearch('');
    setPlatformFilter('');
    setFromDate('');
    setToDate('');
  }

  function handleDeleteWithUndo(shift: Shift) {
    commitPendingDelete();
    const shiftIncome = shift.grossCents + shift.tipsCents;
    const shiftMiles = Math.max(0, shift.endOdometer - shift.startOdometer);

    const applyLocalRestore = () => {
      setShifts((prev) => (prev.some((item) => item.id === shift.id) ? prev : [shift, ...prev]));
      setTotalCount((n) => n + 1);
      setFilteredTotals((prev) => ({
        totalIncomeCents: prev.totalIncomeCents + shiftIncome,
        totalMiles: Math.round((prev.totalMiles + shiftMiles) * 100) / 100,
      }));
    };

    setShifts((prev) => prev.filter((item) => item.id !== shift.id));
    setTotalCount((n) => Math.max(0, n - 1));
    setFilteredTotals((prev) => ({
      totalIncomeCents: Math.max(0, prev.totalIncomeCents - shiftIncome),
      totalMiles: Math.max(0, Math.round((prev.totalMiles - shiftMiles) * 100) / 100),
    }));

    const timerId = window.setTimeout(() => {
      pendingDeleteRef.current = null;
      void api
        .deleteShift(shift.id)
        .then(() => onChanged('Shift deleted.'))
        .catch((err) => {
          applyLocalRestore();
          onChanged(err instanceof ApiError ? err.message : 'Could not delete shift.');
        });
    }, 5000);

    pendingDeleteRef.current = { shift, timerId };
    onChanged({
      message: `${shift.platform} shift removed.`,
      actionLabel: 'Undo',
      onAction: () => {
        const pending = pendingDeleteRef.current;
        if (!pending || pending.shift.id !== shift.id) return;
        window.clearTimeout(pending.timerId);
        pendingDeleteRef.current = null;
        applyLocalRestore();
      },
    });
  }

  const vehicleNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const v of vehicles) map.set(v.id, v.name);
    return map;
  }, [vehicles]);
  const showVehicleLabels = vehicles.filter((v) => v.archivedAt === null).length >= 2;
  const weekStartDay = loadCachedPreferences(userId).weekStartDay;
  const remaining = Math.max(0, totalCount - shifts.length);
  const totalsSummaryText = `${formatCents(filteredTotals.totalIncomeCents)} · ${formatMiles(filteredTotals.totalMiles)} mi`;

  return (
    <div>
      <div className="history-section-head">
        <h2 className="section-title">Shift History</h2>
      </div>

      <HistoryFilterBar
        searchValue={searchInput}
        searchPlaceholder="Search platform or notes…"
        searchLabel="Search shifts"
        selectLabel="Platform"
        selectAllLabel="All Platforms"
        selectValue={platformFilter}
        selectOptions={platformOptions}
        fromDate={fromDate}
        toDate={toDate}
        dateError={dateError}
        hasActiveFilters={hasActiveFilters}
        totalCount={totalCount}
        matchNounSingular="shift"
        matchNounPlural="shifts"
        totalsSummaryText={totalsSummaryText}
        totalsTone="positive"
        weekStartDay={weekStartDay}
        onSearchChange={setSearchInput}
        onSelectChange={setPlatformFilter}
        onFromDateChange={setFromDate}
        onToDateChange={setToDate}
        onApplyDatePreset={(from, to) => {
          setFromDate(from);
          setToDate(to);
        }}
        onClearAll={handleClearAll}
      />

      {loading && (
        <section className="surface state-box">
          <p className="muted" style={{ margin: 0 }}>Loading shifts…</p>
        </section>
      )}

      {!loading && loadError && (
        <LoadErrorBox
          message={loadError}
          onRetry={() => void fetchPage(0, false)}
          onOpenDiagnostics={onOpenDiagnostics}
        />
      )}

      {!loading && !loadError && shifts.length === 0 && (
        <section className="surface state-box">
          <EmptyRoadIllustration />
          {hasActiveFilters ? (
            <>
              <div style={{ fontWeight: 600 }}>No matching shifts</div>
              <p className="muted" style={{ margin: 0 }}>
                Try widening your date range or clearing your search terms.
              </p>
              <button type="button" className="btn-secondary" onClick={handleClearAll}>
                Clear Filters
              </button>
            </>
          ) : (
            <p className="muted" style={{ margin: 0 }}>
              No shifts logged yet. Enter your readings above to record one.
            </p>
          )}
        </section>
      )}

      {!loading && !loadError && shifts.length > 0 && (
        <>
          <div className="list-group">
            {shifts.map((shift) => {
              const miles = shift.endOdometer - shift.startOdometer;
              const income = shift.grossCents + shift.tipsCents;
              return (
                <div className="list-row" key={shift.id}>
                  <div className="row-main">
                    <div className="row-title">{shift.platform}</div>
                    <div className="row-sub tabular">
                      {shift.shiftDate} · {formatMiles(miles)} mi ({shift.startOdometer} → {shift.endOdometer})
                      {showVehicleLabels && shift.vehicleId && vehicleNames.get(shift.vehicleId) ? ` · ${vehicleNames.get(shift.vehicleId)}` : ''}
                      {shift.durationMinutes !== null ? ` · ${formatDuration(shift.durationMinutes)}` : ''}
                      {shift.stopsCount !== null ? ` · ${shift.stopsCount} ${shift.stopsCount === 1 ? 'stop' : 'stops'}` : ''}
                      {shift.splits && shift.splits.length > 0 ? ` · ${formatShiftSplitsSummary(shift.splits)}` : ''}
                      {shift.notes ? ` · ${shift.notes}` : ''}
                    </div>
                  </div>
                  <div className="row-amount positive tabular">{formatCents(income)}</div>
                  <button
                    type="button"
                    className="btn-ghost"
                    aria-label={`Edit ${shift.platform} shift on ${shift.shiftDate}`}
                    title="Edit shift"
                    onClick={() => setEditing({ kind: 'shift', shift })}
                  >
                    <EditIcon />
                  </button>
                  <button
                    type="button"
                    className="btn-ghost danger"
                    aria-label={`Delete ${shift.platform} shift on ${shift.shiftDate}`}
                    title="Delete shift"
                    onClick={() => handleDeleteWithUndo(shift)}
                  >
                    <TrashIcon />
                  </button>
                </div>
              );
            })}
          </div>

          {hasMore && nextOffset !== null && (
            <button
              type="button"
              className="btn-secondary btn-block history-load-more"
              disabled={loadingMore}
              onClick={() => void fetchPage(nextOffset, true)}
            >
              {loadingMore ? 'Loading…' : `Load More (${remaining} remaining)`}
            </button>
          )}
        </>
      )}

      <EditEntrySheet
        target={editing}
        vehicles={vehicles}
        onClose={() => setEditing(null)}
        onSaved={(updated) => {
          if (updated.kind === 'shift') {
            onChanged('Shift updated.');
            void fetchPage(0, false);
          }
          setEditing(null);
        }}
      />
    </div>
  );
}
