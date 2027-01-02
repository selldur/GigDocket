import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import type { Expense, ExpenseCategory, NewExpensePayload } from '../api/types.js';
import { EXPENSE_CATEGORY_LABELS, formatCents } from '../utils/format.js';

interface ReceiptLightboxProps {
  readonly items: readonly Expense[];
  readonly activeIndex: number;
  readonly onChangeIndex: (nextIndex: number) => void;
  readonly onClose: () => void;
  readonly onSave: (id: string, payload: NewExpensePayload) => Promise<void>;
}

const CATEGORIES = Object.keys(EXPENSE_CATEGORY_LABELS) as ExpenseCategory[];

/**
 * Side-by-side split-pane receipt viewer with editable expense details and
 * `←`/`→` prev/next receipt navigation.
 */
export function ReceiptLightbox({
  items,
  activeIndex,
  onChangeIndex,
  onClose,
  onSave,
}: ReceiptLightboxProps) {
  const expense = items[activeIndex];
  const [zoomed, setZoomed] = useState(false);
  const [category, setCategory] = useState<ExpenseCategory>(expense?.category ?? 'other');
  const [amount, setAmount] = useState(expense ? (expense.amountCents / 100).toFixed(2) : '');
  const [notes, setNotes] = useState(expense?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!expense) return;
    setCategory(expense.category);
    setAmount((expense.amountCents / 100).toFixed(2));
    setNotes(expense.notes);
    setZoomed(false);
    setError(null);
  }, [expense]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'SELECT' ||
        target?.tagName === 'TEXTAREA';

      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (!inField && e.key === 'ArrowLeft' && activeIndex > 0) {
        e.preventDefault();
        onChangeIndex(activeIndex - 1);
      } else if (!inField && e.key === 'ArrowRight' && activeIndex < items.length - 1) {
        e.preventDefault();
        onChangeIndex(activeIndex + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, items.length, onChangeIndex, onClose]);

  if (!expense) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!expense) return;
    const cents = Math.round(Number(amount) * 100);
    if (!Number.isFinite(cents) || cents <= 0) {
      setError('Enter a positive dollar amount.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(expense.id, {
        expenseDate: expense.expenseDate,
        category,
        amountCents: cents,
        odometer: expense.odometer,
        fuelGallons: expense.fuelGallons,
        isFullTank: expense.isFullTank,
        vehicleId: expense.vehicleId ?? null,
        store: expense.store,
        location: expense.location,
        notes: notes.trim(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save expense.');
    } finally {
      setSaving(false);
    }
  }

  const receiptUrl = api.getExpenseReceiptUrl(expense.id, expense.updatedAt);

  return (
    <div
      className="lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Receipt lightbox"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="lightbox-panel">
        <div className="lightbox-image-pane">
          <img
            src={receiptUrl}
            alt={`Receipt for ${EXPENSE_CATEGORY_LABELS[expense.category]} on ${expense.expenseDate}`}
            style={{
              cursor: zoomed ? 'zoom-out' : 'zoom-in',
              transform: zoomed ? 'scale(1.65)' : 'none',
              transformOrigin: 'center center',
              transition: 'transform 140ms ease',
            }}
            onClick={() => setZoomed((z) => !z)}
          />
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button
              type="button"
              className="btn-secondary desk-mini-btn"
              disabled={activeIndex <= 0}
              onClick={() => onChangeIndex(activeIndex - 1)}
            >
              ← Prev
            </button>
            <span style={{ color: 'var(--lightbox-fg)', fontSize: 12 }} className="tabular">
              {activeIndex + 1} / {items.length}
            </span>
            <button
              type="button"
              className="btn-secondary desk-mini-btn"
              disabled={activeIndex >= items.length - 1}
              onClick={() => onChangeIndex(activeIndex + 1)}
            >
              Next →
            </button>
          </div>
        </div>

        <form className="lightbox-meta-pane" onSubmit={(e) => void handleSubmit(e)}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <h2 className="desk-card-title" style={{ fontSize: 16 }}>
                {EXPENSE_CATEGORY_LABELS[expense.category]}
              </h2>
              <p className="desk-card-note tabular">
                {expense.expenseDate} · {formatCents(expense.amountCents)}
              </p>
            </div>
            <button type="button" className="btn-ghost" onClick={onClose}>
              Close
            </button>
          </div>

          {error && <div className="error-banner" role="alert">{error}</div>}

          <label className="field">
            Category
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
            >
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {EXPENSE_CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            Amount ($)
            <input
              type="number"
              step="0.01"
              min="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>

          <label className="field">
            Notes
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </label>

          <div className="inline-actions" style={{ marginTop: 'auto' }}>
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save Changes'}
            </button>
            <button type="button" className="btn-secondary" onClick={onClose}>
              Done
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
