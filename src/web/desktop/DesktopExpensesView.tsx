import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type { Expense, ExpenseCategory, NewExpensePayload, ToastPayload } from '../api/types.js';
import { LoadErrorBox } from '../components/LoadErrorBox.js';
import { EXPENSE_CATEGORY_LABELS, formatCents, formatGallons } from '../utils/format.js';
import { buildExpensesCsv, triggerCsvDownload } from './csvExport.js';
import { ReceiptLightbox } from './ReceiptLightbox.js';

type SortKey = 'date' | 'category' | 'amount' | 'odometer' | 'receipt';

interface DesktopExpensesViewProps {
  readonly dateParams: { readonly from?: string; readonly to?: string };
  readonly refreshToken: number;
  readonly onChanged: (payload: string | ToastPayload) => void;
  readonly onOpenDiagnostics: () => void;
}

interface EditDraft {
  readonly category: ExpenseCategory;
  readonly amount: string;
  readonly odometer: string;
  readonly notes: string;
}

const CATEGORIES = Object.keys(EXPENSE_CATEGORY_LABELS) as ExpenseCategory[];

/** Full-width sortable/filterable Expenses table with inline edit, bulk actions & Receipt Lightbox. */
export function DesktopExpensesView({
  dateParams,
  refreshToken,
  onChanged,
  onOpenDiagnostics,
}: DesktopExpensesViewProps) {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<ExpenseCategory | ''>('');
  const [sortKey, setSortKey] = useState<SortKey>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<EditDraft | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listExpenses({ ...dateParams, limit: 500 });
      setExpenses(res.expenses);
      setTotalCount(res.totalCount);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load expenses.');
    } finally {
      setLoading(false);
    }
  }, [dateParams]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshToken]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = expenses.filter((e) => {
      if (categoryFilter && e.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        EXPENSE_CATEGORY_LABELS[e.category].toLowerCase().includes(q) ||
        e.notes.toLowerCase().includes(q) ||
        e.store.toLowerCase().includes(q) ||
        e.expenseDate.includes(q)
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
  }, [expenses, search, categoryFilter, sortKey, sortDir]);

  const receiptExpenses = useMemo(() => visible.filter((e) => e.receipt !== null), [visible]);

  const beginEdit = useCallback((exp: Expense) => {
    setEditingId(exp.id);
    setDraft({
      category: exp.category,
      amount: (exp.amountCents / 100).toFixed(2),
      odometer: exp.odometer === null ? '' : String(exp.odometer),
      notes: exp.notes,
    });
  }, []);

  const cancelEdit = useCallback(() => {
    setEditingId(null);
    setDraft(null);
  }, []);

  const saveExpensePayload = useCallback(async (id: string, payload: NewExpensePayload) => {
    await api.updateExpense(id, payload);
    onChanged('Expense updated.');
  }, [onChanged]);

  const saveEdit = useCallback(async (exp: Expense) => {
    if (!draft) return;
    const amountCents = Math.round(Number(draft.amount) * 100);
    const odometer = draft.odometer.trim() === '' ? null : Number(draft.odometer);
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      onChanged('Enter a positive dollar amount.');
      return;
    }
    setBusy(true);
    try {
      await saveExpensePayload(exp.id, {
        expenseDate: exp.expenseDate,
        category: draft.category,
        amountCents,
        odometer,
        fuelGallons: exp.fuelGallons,
        isFullTank: exp.isFullTank,
        vehicleId: exp.vehicleId ?? null,
        store: exp.store,
        location: exp.location,
        notes: draft.notes.trim(),
      });
      setEditingId(null);
      setDraft(null);
    } catch (err) {
      onChanged(err instanceof ApiError ? err.message : 'Unable to save expense.');
    } finally {
      setBusy(false);
    }
  }, [draft, saveExpensePayload, onChanged]);

  const openReceiptFor = useCallback((exp: Expense) => {
    const idx = receiptExpenses.findIndex((r) => r.id === exp.id);
    if (idx >= 0) setLightboxIndex(idx);
  }, [receiptExpenses]);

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
      if (inField || editingId || lightboxIndex !== null) return;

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
      } else if (e.key.toLowerCase() === 'r' && visible[focusedIndex]?.receipt) {
        e.preventDefault();
        openReceiptFor(visible[focusedIndex]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingId, lightboxIndex, cancelEdit, visible, focusedIndex, beginEdit, openReceiptFor]);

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

  async function handleBulkDelete() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBusy(true);
    setConfirmBulkDelete(false);
    const results = await Promise.allSettled(ids.map((id) => api.deleteExpense(id)));
    const okCount = results.filter((r) => r.status === 'fulfilled').length;
    const failCount = results.length - okCount;
    setSelectedIds(new Set());
    setBusy(false);
    onChanged(
      failCount > 0
        ? `Deleted ${okCount} expense(s); ${failCount} failed.`
        : `Deleted ${okCount} expense(s).`,
    );
  }

  function handleBulkExport() {
    const chosen = visible.filter((e) => selectedIds.has(e.id));
    if (chosen.length === 0) return;
    triggerCsvDownload('hivedocket-expenses-selected.csv', buildExpensesCsv(chosen));
    onChanged(`Exported ${chosen.length} expense(s) to CSV.`);
  }

  if (loading && expenses.length === 0) {
    return <section className="surface state-box"><p className="muted" style={{ margin: 0 }}>Loading expenses…</p></section>;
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
            placeholder="Search expenses ( / )"
            aria-label="Search expenses"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            className="desk-inline-input"
            style={{ width: 'auto', minHeight: 38, borderColor: 'var(--hairline)' }}
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as ExpenseCategory | '')}
          >
            <option value="">All Categories</option>
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>{EXPENSE_CATEGORY_LABELS[cat]}</option>
            ))}
          </select>
        </div>
        <span className="muted tabular" style={{ fontSize: 12 }}>
          {visible.length} shown{totalCount > expenses.length ? ` of ${totalCount} (capped at 500)` : ''}
        </span>
      </div>

      {selectedIds.size > 0 && (
        <div className="desk-bulk-bar" role="region" aria-label="Bulk expense actions">
          <span>{selectedIds.size} selected</span>
          <div className="inline-actions">
            <button type="button" className="btn-secondary desk-mini-btn" onClick={handleBulkExport}>Export CSV</button>
            {confirmBulkDelete ? (
              <>
                <button type="button" className="btn-danger desk-mini-btn" disabled={busy} onClick={() => void handleBulkDelete()}>
                  Confirm Delete ({selectedIds.size})
                </button>
                <button type="button" className="btn-ghost desk-mini-btn" onClick={() => setConfirmBulkDelete(false)}>Cancel</button>
              </>
            ) : (
              <button type="button" className="btn-danger desk-mini-btn" disabled={busy} onClick={() => setConfirmBulkDelete(true)}>
                Delete Selected
              </button>
            )}
            <button type="button" className="btn-ghost desk-mini-btn" onClick={() => setSelectedIds(new Set())}>Clear</button>
          </div>
        </div>
      )}

      <div className="desk-table-wrap">
        <table className="desk-table" aria-label="Expenses table">
          <thead>
            <tr>
              <th style={{ width: 34 }}>
                <input
                  type="checkbox"
                  aria-label="Select all visible expenses"
                  checked={visible.length > 0 && selectedIds.size === visible.length}
                  onChange={() =>
                    setSelectedIds(
                      selectedIds.size === visible.length && visible.length > 0
                        ? new Set()
                        : new Set(visible.map((e) => e.id)),
                    )
                  }
                />
              </th>
              <th><button type="button" onClick={() => toggleSort('date')}>Date {sortArrow('date')}</button></th>
              <th><button type="button" onClick={() => toggleSort('category')}>Category {sortArrow('category')}</button></th>
              <th className="desk-num"><button type="button" onClick={() => toggleSort('amount')}>Amount {sortArrow('amount')}</button></th>
              <th className="desk-num"><button type="button" onClick={() => toggleSort('odometer')}>Odo {sortArrow('odometer')}</button></th>
              <th className="desk-num">Gal</th>
              <th><button type="button" onClick={() => toggleSort('receipt')}>Receipt {sortArrow('receipt')}</button></th>
              <th>Notes</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr>
                <td colSpan={9} style={{ textAlign: 'center', padding: 28 }} className="muted">
                  No expenses match your current filters.
                </td>
              </tr>
            ) : (
              visible.map((exp, idx) => {
                const isEditing = editingId === exp.id && draft !== null;
                return (
                  <tr
                    key={exp.id}
                    className={`${selectedIds.has(exp.id) ? 'selected' : ''} ${idx === focusedIndex ? 'focused' : ''}`}
                    onClick={() => setFocusedIndex(idx)}
                  >
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select expense on ${exp.expenseDate}`}
                        checked={selectedIds.has(exp.id)}
                        onChange={() => toggleSelect(exp.id)}
                      />
                    </td>
                    <td className="tabular">{exp.expenseDate}</td>
                    <td>
                      {isEditing ? (
                        <select
                          className="desk-inline-input"
                          value={draft.category}
                          onChange={(e) => setDraft({ ...draft, category: e.target.value as ExpenseCategory })}
                        >
                          {CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>{EXPENSE_CATEGORY_LABELS[cat]}</option>
                          ))}
                        </select>
                      ) : EXPENSE_CATEGORY_LABELS[exp.category]}
                    </td>
                    <td className="desk-num negative" style={{ fontWeight: 700 }}>
                      {isEditing ? (
                        <input
                          type="number"
                          step="0.01"
                          className="desk-inline-input"
                          style={{ width: 82, textAlign: 'right' }}
                          value={draft.amount}
                          onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
                          onKeyDown={(e) => { if (e.key === 'Enter') void saveEdit(exp); }}
                        />
                      ) : `−${formatCents(exp.amountCents)}`}
                    </td>
                    <td className="desk-num">
                      {isEditing ? (
                        <input
                          type="number"
                          className="desk-inline-input"
                          style={{ width: 82, textAlign: 'right' }}
                          value={draft.odometer}
                          onChange={(e) => setDraft({ ...draft, odometer: e.target.value })}
                          onKeyDown={(e) => { if (e.key === 'Enter') void saveEdit(exp); }}
                        />
                      ) : (exp.odometer ?? '—')}
                    </td>
                    <td className="desk-num">{exp.fuelGallons === null ? '—' : formatGallons(exp.fuelGallons)}</td>
                    <td>
                      {exp.receipt ? (
                        <button type="button" className="btn-secondary desk-mini-btn" onClick={() => openReceiptFor(exp)}>
                          View
                        </button>
                      ) : <span className="muted">—</span>}
                    </td>
                    <td className="desk-notes-cell" title={exp.notes}>
                      {isEditing ? (
                        <input
                          className="desk-inline-input"
                          value={draft.notes}
                          onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                          onKeyDown={(e) => { if (e.key === 'Enter') void saveEdit(exp); }}
                        />
                      ) : (exp.notes || exp.store || '—')}
                    </td>
                    <td>
                      <div className="desk-row-actions">
                        {isEditing ? (
                          <>
                            <button type="button" className="btn-primary desk-mini-btn" disabled={busy} onClick={() => void saveEdit(exp)}>Save</button>
                            <button type="button" className="btn-ghost desk-mini-btn" onClick={cancelEdit}>Cancel</button>
                          </>
                        ) : (
                          <button type="button" className="btn-ghost desk-mini-btn" onClick={() => beginEdit(exp)}>Edit</button>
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

      {lightboxIndex !== null && (
        <ReceiptLightbox
          items={receiptExpenses}
          activeIndex={lightboxIndex}
          onChangeIndex={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onSave={saveExpensePayload}
        />
      )}
    </>
  );
}

function sortValue(exp: Expense, key: SortKey): string | number {
  switch (key) {
    case 'date': return `${exp.expenseDate}T${exp.createdAt}`;
    case 'category': return EXPENSE_CATEGORY_LABELS[exp.category];
    case 'amount': return exp.amountCents;
    case 'odometer': return exp.odometer ?? -1;
    case 'receipt': return exp.receipt ? 1 : 0;
  }
}
