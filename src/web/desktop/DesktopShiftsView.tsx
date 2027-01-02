import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type { NewShiftPayload, Shift, ToastPayload } from '../api/types.js';
import { LoadErrorBox } from '../components/LoadErrorBox.js';
import { formatCents, formatDuration, formatMiles } from '../utils/format.js';
import { buildShiftsCsv, triggerCsvDownload } from './csvExport.js';

type SortKey = 'date' | 'platform' | 'miles' | 'duration' | 'stops' | 'total' | 'rate';

interface DesktopShiftsViewProps {
  readonly dateParams: { readonly from?: string; readonly to?: string };
  readonly refreshToken: number;
  readonly onChanged: (payload: string | ToastPayload) => void;
  readonly onOpenDiagnostics: () => void;
}

interface EditDraft {
  readonly platform: string;
  readonly gross: string;
  readonly tips: string;
  readonly stops: string;
  readonly notes: string;
}

/** Full-width sortable/filterable Shifts data table with inline edit & bulk actions. */
export function DesktopShiftsView({
  dateParams,
  refreshToken,
  onChanged,
  onOpenDiagnostics,
}: DesktopShiftsViewProps) {
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [platformFilter, setPlatformFilter] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<EditDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listShifts({ ...dateParams, limit: 500 });
      setShifts(res.shifts);
      setTotalCount(res.totalCount);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load shifts.');
    } finally {
      setLoading(false);
    }
  }, [dateParams]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshToken]);

  const platforms = useMemo(() => {
    const set = new Set<string>();
    for (const s of shifts) set.add(s.platform);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [shifts]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = shifts.filter((s) => {
      if (platformFilter && s.platform !== platformFilter) return false;
      if (!q) return true;
      return (
        s.platform.toLowerCase().includes(q) ||
        s.notes.toLowerCase().includes(q) ||
        s.shiftDate.includes(q)
      );
    });
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const valA = sortValue(a, sortKey);
      const valB = sortValue(b, sortKey);
      if (typeof valA === 'string' && typeof valB === 'string') {
        return valA.localeCompare(valB) * dir;
      }
      return (Number(valA) - Number(valB)) * dir;
    });
  }, [shifts, search, platformFilter, sortKey, sortDir]);

  const beginEdit = useCallback((shift: Shift) => {
    setEditingId(shift.id);
    setDraft({
      platform: shift.platform,
      gross: (shift.grossCents / 100).toFixed(2),
      tips: (shift.tipsCents / 100).toFixed(2),
      stops: shift.stopsCount === null ? '' : String(shift.stopsCount),
      notes: shift.notes,
    });
  }, []);

  const cancelEdit = useCallback(() => {
    setEditingId(null);
    setDraft(null);
  }, []);

  const saveEdit = useCallback(async (shift: Shift) => {
    if (!draft) return;
    const grossCents = Math.round(Number(draft.gross) * 100);
    const tipsCents = Math.round(Number(draft.tips || '0') * 100);
    const stopsCount = draft.stops.trim() === '' ? null : Math.round(Number(draft.stops));
    if (!draft.platform.trim() || !Number.isFinite(grossCents) || grossCents < 0) {
      onChanged('Enter a valid platform and gross amount.');
      return;
    }
    if (stopsCount !== null && (!Number.isInteger(stopsCount) || stopsCount < 0)) {
      onChanged('Stops must be a non-negative whole number.');
      return;
    }
    setBusy(true);
    try {
      const payload: NewShiftPayload = {
        shiftDate: shift.shiftDate,
        platform: draft.platform.trim(),
        startOdometer: shift.startOdometer,
        endOdometer: shift.endOdometer,
        grossCents,
        tipsCents: Number.isFinite(tipsCents) && tipsCents >= 0 ? tipsCents : 0,
        stopsCount,
        ...(shift.splits && shift.splits.length > 0
          ? {
              splits: shift.splits.map((leg) => ({
                platform: leg.platform,
                grossCents: leg.grossCents,
                tipsCents: leg.tipsCents,
              })),
            }
          : {}),
        vehicleId: shift.vehicleId ?? null,
        notes: draft.notes.trim(),
        ...(shift.startedAt ? { startedAt: shift.startedAt } : {}),
        ...(shift.endedAt ? { endedAt: shift.endedAt } : {}),
      };
      await api.updateShift(shift.id, payload);
      setEditingId(null);
      setDraft(null);
      onChanged('Shift updated.');
    } catch (err) {
      onChanged(err instanceof ApiError ? err.message : 'Unable to save shift.');
    } finally {
      setBusy(false);
    }
  }, [draft, onChanged]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'SELECT' ||
        target?.tagName === 'TEXTAREA';

      if (e.key === 'Escape' && editingId) {
        e.preventDefault();
        cancelEdit();
        return;
      }
      if (inField || editingId) return;

      if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if ((e.key === 'j' || e.key === 'ArrowDown') && visible.length > 0) {
        e.preventDefault();
        setFocusedIndex((i) => Math.min(visible.length - 1, i + 1));
      } else if ((e.key === 'k' || e.key === 'ArrowUp') && visible.length > 0) {
        e.preventDefault();
        setFocusedIndex((i) => Math.max(0, i - 1));
      } else if (e.key === ' ' && visible[focusedIndex]) {
        e.preventDefault();
        toggleSelect(visible[focusedIndex].id);
      } else if (e.key === 'Enter' && visible[focusedIndex]) {
        e.preventDefault();
        beginEdit(visible[focusedIndex]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingId, cancelEdit, visible, focusedIndex, beginEdit]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortKey(key); setSortDir(key === 'date' ? 'desc' : 'asc'); }
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    if (selectedIds.size === visible.length && visible.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visible.map((s) => s.id)));
    }
  }

  async function handleBulkDelete() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBusy(true);
    setConfirmBulkDelete(false);
    const results = await Promise.allSettled(ids.map((id) => api.deleteShift(id)));
    const okCount = results.filter((r) => r.status === 'fulfilled').length;
    const failCount = results.length - okCount;
    setSelectedIds(new Set());
    setBusy(false);
    onChanged(
      failCount > 0
        ? `Deleted ${okCount} shift(s); ${failCount} failed.`
        : `Deleted ${okCount} shift(s).`,
    );
  }

  function handleBulkExport() {
    const chosen = visible.filter((s) => selectedIds.has(s.id));
    if (chosen.length === 0) return;
    triggerCsvDownload('hivedocket-shifts-selected.csv', buildShiftsCsv(chosen));
    onChanged(`Exported ${chosen.length} shift(s) to CSV.`);
  }

  if (loading && shifts.length === 0) {
    return <section className="surface state-box"><p className="muted" style={{ margin: 0 }}>Loading shifts…</p></section>;
  }
  if (error) {
    return <LoadErrorBox message={error} onRetry={() => void loadData()} onOpenDiagnostics={onOpenDiagnostics} />;
  }

  const sortArrow = (key: SortKey) => (sortKey === key ? (sortDir === 'asc' ? '↑' : '↓') : '');

  return (
    <>
      <div className="desk-toolbar">
        <div className="desk-toolbar-left">
          <input
            ref={searchRef}
            type="search"
            className="history-search-input"
            style={{ maxWidth: 280, paddingLeft: 12, fontSize: 14 }}
            placeholder="Search shifts ( / )"
            aria-label="Search shifts"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            className="desk-inline-input"
            style={{ width: 'auto', minHeight: 38, borderColor: 'var(--hairline)' }}
            aria-label="Filter by platform"
            value={platformFilter}
            onChange={(e) => setPlatformFilter(e.target.value)}
          >
            <option value="">All Platforms</option>
            {platforms.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </div>
        <span className="muted tabular" style={{ fontSize: 12 }}>
          {visible.length} shown{totalCount > shifts.length ? ` of ${totalCount} (capped at 500)` : ''}
        </span>
      </div>

      {selectedIds.size > 0 && (
        <div className="desk-bulk-bar" role="region" aria-label="Bulk shift actions">
          <span>{selectedIds.size} selected</span>
          <div className="inline-actions">
            <button type="button" className="btn-secondary desk-mini-btn" onClick={handleBulkExport}>
              Export CSV
            </button>
            {confirmBulkDelete ? (
              <>
                <button type="button" className="btn-danger desk-mini-btn" disabled={busy} onClick={() => void handleBulkDelete()}>
                  Confirm Delete ({selectedIds.size})
                </button>
                <button type="button" className="btn-ghost desk-mini-btn" onClick={() => setConfirmBulkDelete(false)}>
                  Cancel
                </button>
              </>
            ) : (
              <button type="button" className="btn-danger desk-mini-btn" disabled={busy} onClick={() => setConfirmBulkDelete(true)}>
                Delete Selected
              </button>
            )}
            <button type="button" className="btn-ghost desk-mini-btn" onClick={() => setSelectedIds(new Set())}>
              Clear
            </button>
          </div>
        </div>
      )}

      <div className="desk-table-wrap">
        <table className="desk-table" aria-label="Shifts table">
          <thead>
            <tr>
              <th style={{ width: 34 }}>
                <input
                  type="checkbox"
                  aria-label="Select all visible shifts"
                  checked={visible.length > 0 && selectedIds.size === visible.length}
                  onChange={toggleSelectAll}
                />
              </th>
              <th><button type="button" onClick={() => toggleSort('date')}>Date {sortArrow('date')}</button></th>
              <th><button type="button" onClick={() => toggleSort('platform')}>Platform {sortArrow('platform')}</button></th>
              <th className="desk-num"><button type="button" onClick={() => toggleSort('miles')}>Miles {sortArrow('miles')}</button></th>
              <th className="desk-num"><button type="button" onClick={() => toggleSort('duration')}>Dur {sortArrow('duration')}</button></th>
              <th className="desk-num"><button type="button" onClick={() => toggleSort('stops')}>Stops {sortArrow('stops')}</button></th>
              <th className="desk-num">Gross</th>
              <th className="desk-num">Tips</th>
              <th className="desk-num"><button type="button" onClick={() => toggleSort('total')}>Total {sortArrow('total')}</button></th>
              <th className="desk-num"><button type="button" onClick={() => toggleSort('rate')}>$/hr {sortArrow('rate')}</button></th>
              <th>Notes</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr>
                <td colSpan={12} style={{ textAlign: 'center', padding: 28 }} className="muted">
                  No shifts match your current filters.
                </td>
              </tr>
            ) : (
              visible.map((s, idx) => {
                const isEditing = editingId === s.id && draft !== null;
                const miles = s.endOdometer - s.startOdometer;
                const total = s.grossCents + s.tipsCents;
                const hourly = s.durationMinutes && s.durationMinutes > 0
                  ? Math.round((total / (s.durationMinutes / 60)))
                  : null;
                return (
                  <tr
                    key={s.id}
                    className={`${selectedIds.has(s.id) ? 'selected' : ''} ${idx === focusedIndex ? 'focused' : ''}`}
                    onClick={() => setFocusedIndex(idx)}
                  >
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select shift on ${s.shiftDate}`}
                        checked={selectedIds.has(s.id)}
                        onChange={() => toggleSelect(s.id)}
                      />
                    </td>
                    <td className="tabular">{s.shiftDate}</td>
                    <td>
                      {isEditing ? (
                        <input
                          className="desk-inline-input"
                          value={draft.platform}
                          onChange={(e) => setDraft({ ...draft, platform: e.target.value })}
                          onKeyDown={(e) => { if (e.key === 'Enter') void saveEdit(s); }}
                        />
                      ) : s.platform}
                    </td>
                    <td className="desk-num">{formatMiles(miles)}</td>
                    <td className="desk-num">{formatDuration(s.durationMinutes)}</td>
                    <td className="desk-num">
                      {isEditing ? (
                        <input
                          type="number"
                          className="desk-inline-input"
                          style={{ width: 62, textAlign: 'right' }}
                          value={draft.stops}
                          onChange={(e) => setDraft({ ...draft, stops: e.target.value })}
                          onKeyDown={(e) => { if (e.key === 'Enter') void saveEdit(s); }}
                        />
                      ) : (s.stopsCount ?? '—')}
                    </td>
                    <td className="desk-num">
                      {isEditing ? (
                        <input
                          type="number"
                          step="0.01"
                          className="desk-inline-input"
                          style={{ width: 80, textAlign: 'right' }}
                          value={draft.gross}
                          onChange={(e) => setDraft({ ...draft, gross: e.target.value })}
                          onKeyDown={(e) => { if (e.key === 'Enter') void saveEdit(s); }}
                        />
                      ) : formatCents(s.grossCents)}
                    </td>
                    <td className="desk-num">
                      {isEditing ? (
                        <input
                          type="number"
                          step="0.01"
                          className="desk-inline-input"
                          style={{ width: 76, textAlign: 'right' }}
                          value={draft.tips}
                          onChange={(e) => setDraft({ ...draft, tips: e.target.value })}
                          onKeyDown={(e) => { if (e.key === 'Enter') void saveEdit(s); }}
                        />
                      ) : formatCents(s.tipsCents)}
                    </td>
                    <td className="desk-num positive" style={{ fontWeight: 700 }}>{formatCents(total)}</td>
                    <td className="desk-num">{hourly === null ? '—' : formatCents(hourly)}</td>
                    <td className="desk-notes-cell" title={s.notes}>
                      {isEditing ? (
                        <input
                          className="desk-inline-input"
                          value={draft.notes}
                          onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                          onKeyDown={(e) => { if (e.key === 'Enter') void saveEdit(s); }}
                        />
                      ) : (s.notes || '—')}
                    </td>
                    <td>
                      <div className="desk-row-actions">
                        {isEditing ? (
                          <>
                            <button type="button" className="btn-primary desk-mini-btn" disabled={busy} onClick={() => void saveEdit(s)}>Save</button>
                            <button type="button" className="btn-ghost desk-mini-btn" onClick={cancelEdit}>Cancel</button>
                          </>
                        ) : (
                          <button type="button" className="btn-ghost desk-mini-btn" onClick={() => beginEdit(s)}>Edit</button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

function sortValue(shift: Shift, key: SortKey): string | number {
  switch (key) {
    case 'date': return `${shift.shiftDate}T${shift.createdAt}`;
    case 'platform': return shift.platform.toLowerCase();
    case 'miles': return shift.endOdometer - shift.startOdometer;
    case 'duration': return shift.durationMinutes ?? -1;
    case 'stops': return shift.stopsCount ?? -1;
    case 'total': return shift.grossCents + shift.tipsCents;
    case 'rate':
      return shift.durationMinutes && shift.durationMinutes > 0
        ? (shift.grossCents + shift.tipsCents) / shift.durationMinutes
        : -1;
  }
}
