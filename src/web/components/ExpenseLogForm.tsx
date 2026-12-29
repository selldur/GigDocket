import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { api, ApiError } from '../api/client.js';
import type { ExpenseCategory, NewExpensePayload, Vehicle } from '../api/types.js';
import { clearDraft, loadDraft, saveDraft, type DraftCheckpoint } from '../utils/draftCheckpoint.js';
import { todayIsoDate } from '../utils/format.js';
import { resizeReceiptImage } from '../utils/imageResize.js';
import { defaultOfflineQueueStorage, generateOfflineId, isNetworkError } from '../utils/offlineQueue.js';
import { DraftResumeBanner } from './DraftResumeBanner.js';
import { ExpenseFormFields, isExpenseCategory, validateExpenseFormInput } from './ExpenseFormFields.js';
import { ReceiptIcon } from './Icons.js';
import { VehiclePickerField } from './VehiclePickerField.js';

const EXPENSE_DRAFT_SCOPE = 'expense';

interface ExpenseDraft {
  readonly amount: string;
  readonly category: ExpenseCategory;
  readonly store: string;
  readonly location: string;
  readonly odometer: string;
  readonly fuelGallons: string;
  readonly isFullTank?: boolean;
  readonly expenseDate: string;
  readonly dateTouched: boolean;
  readonly notes: string;
}

interface ExpenseLogFormProps {
  readonly userId: string;
  readonly vehicles: readonly Vehicle[];
  readonly storeSuggestions: readonly string[];
  readonly locationSuggestions: readonly string[];
  readonly onSaved: (message: string) => Promise<void>;
  readonly onQueuedOffline: (message: string) => Promise<void>;
}

/** Log Expense form with draft checkpoints, receipt compression, and offline queueing. */
export function ExpenseLogForm({
  userId,
  vehicles,
  storeSuggestions,
  locationSuggestions,
  onSaved,
  onQueuedOffline,
}: ExpenseLogFormProps) {
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('fuel');
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [store, setStore] = useState('');
  const [location, setLocation] = useState('');
  const [odometer, setOdometer] = useState('');
  const [fuelGallons, setFuelGallons] = useState('');
  const [isFullTank, setIsFullTank] = useState(true);
  const [expenseDate, setExpenseDate] = useState(todayIsoDate);
  const [dateTouched, setDateTouched] = useState(false);
  const [notes, setNotes] = useState('');
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [hasUserEdited, setHasUserEdited] = useState(false);
  const [availableDraft, setAvailableDraft] = useState<DraftCheckpoint<ExpenseDraft> | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !dateTouched) {
        setExpenseDate(todayIsoDate());
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [dateTouched]);

  useEffect(() => {
    setHasUserEdited(false);
    setAvailableDraft(loadDraft<ExpenseDraft>(userId, EXPENSE_DRAFT_SCOPE));
  }, [userId]);

  useEffect(() => {
    if (!hasUserEdited) return;
    const isNonEmpty =
      amount.trim() !== '' ||
      store.trim() !== '' ||
      location.trim() !== '' ||
      odometer.trim() !== '' ||
      fuelGallons.trim() !== '' ||
      !isFullTank ||
      notes.trim() !== '' ||
      category !== 'fuel' ||
      dateTouched;
    if (isNonEmpty) {
      saveDraft<ExpenseDraft>(userId, EXPENSE_DRAFT_SCOPE, {
        amount, category, store, location, odometer, fuelGallons, isFullTank, expenseDate, dateTouched, notes,
      });
    } else {
      clearDraft(userId, EXPENSE_DRAFT_SCOPE);
    }
  }, [userId, hasUserEdited, amount, category, store, location, odometer, fuelGallons, isFullTank, expenseDate, dateTouched, notes]);

  useEffect(() => {
    return () => {
      if (receiptPreviewUrl) URL.revokeObjectURL(receiptPreviewUrl);
    };
  }, [receiptPreviewUrl]);

  function clearPendingReceipt() {
    setReceiptFile(null);
    setReceiptPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function handleReceiptChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    if (!file) return;
    setReceiptFile(file);
    setReceiptPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
  }

  function resetForm() {
    clearDraft(userId, EXPENSE_DRAFT_SCOPE);
    setAvailableDraft(null);
    setHasUserEdited(false);
    setAmount('');
    setCategory('fuel');
    setStore('');
    setLocation('');
    setOdometer('');
    setFuelGallons('');
    setIsFullTank(true);
    setExpenseDate(todayIsoDate());
    setDateTouched(false);
    setNotes('');
    clearPendingReceipt();
  }

  function handleResumeDraft() {
    if (!availableDraft) return;
    const d = availableDraft.data;
    setAmount(typeof d.amount === 'string' ? d.amount : '');
    setCategory(typeof d.category === 'string' && isExpenseCategory(d.category) ? d.category : 'fuel');
    setStore(typeof d.store === 'string' ? d.store : '');
    setLocation(typeof d.location === 'string' ? d.location : '');
    setOdometer(typeof d.odometer === 'string' ? d.odometer : '');
    setFuelGallons(typeof d.fuelGallons === 'string' ? d.fuelGallons : '');
    setIsFullTank(typeof d.isFullTank === 'boolean' ? d.isFullTank : true);
    if (typeof d.expenseDate === 'string' && d.expenseDate !== '') setExpenseDate(d.expenseDate);
    setDateTouched(Boolean(d.dateTouched));
    setNotes(typeof d.notes === 'string' ? d.notes : '');
    setAvailableDraft(null);
    setHasUserEdited(true);
  }

  async function queueOffline(
    payload: NewExpensePayload,
    preparedReceipt: Blob | undefined,
    receiptName: string | undefined,
    syncedExpenseId?: string,
  ) {
    await defaultOfflineQueueStorage.put({
      id: generateOfflineId('offline-exp-'),
      userId,
      createdAt: Date.now(),
      kind: 'create_expense',
      payload,
      ...(preparedReceipt ? { receiptBlob: preparedReceipt, receiptName } : {}),
      ...(syncedExpenseId ? { syncedExpenseId } : {}),
      lastError: null,
    });
    resetForm();
    await onQueuedOffline(
      syncedExpenseId
        ? 'Expense saved; receipt queued offline for sync.'
        : 'Expense queued offline — will sync when online.',
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    const validated = validateExpenseFormInput({
      expenseDate,
      category,
      amount,
      store,
      location,
      odometer,
      fuelGallons,
      isFullTank,
      notes,
    });
    if (!validated.ok) {
      return setFormError(validated.error);
    }

    setSaving(true);
    const activeVehicles = vehicles.filter((v) => v.archivedAt === null);
    const chosenVehicleId =
      category !== 'non_car' && activeVehicles.length >= 2
        ? (vehicleId ?? (activeVehicles.find((v) => v.isDefault) ?? activeVehicles[0])?.id ?? null)
        : null;
    const expensePayload: NewExpensePayload = {
      ...validated.payload,
      ...(chosenVehicleId ? { vehicleId: chosenVehicleId } : {}),
    };

    let preparedReceipt: Blob | undefined;
    const receiptName = receiptFile?.name;
    if (receiptFile) {
      try {
        preparedReceipt = await resizeReceiptImage(receiptFile);
      } catch {
        preparedReceipt = receiptFile;
      }
    }

    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await queueOffline(expensePayload, preparedReceipt, receiptName);
        return;
      }

      const created = await api.createExpense(expensePayload);
      let receiptWarning: string | null = null;
      if (preparedReceipt) {
        try {
          await api.uploadExpenseReceipt(created.expense.id, preparedReceipt);
        } catch (uploadErr) {
          if (isNetworkError(uploadErr)) {
            await queueOffline(expensePayload, preparedReceipt, receiptName, created.expense.id);
            return;
          }
          receiptWarning = uploadErr instanceof ApiError ? uploadErr.message : 'Receipt upload failed';
        }
      }

      resetForm();
      await onSaved(
        receiptWarning
          ? `Expense saved, but receipt failed (${receiptWarning}). Edit the expense to retry.`
          : 'Expense saved.',
      );
    } catch (err) {
      if (isNetworkError(err)) {
        await queueOffline(expensePayload, preparedReceipt, receiptName);
        return;
      }
      setFormError(err instanceof ApiError ? err.message : 'Could not save expense.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="surface">
      <h2 className="section-title">Log Expense</h2>
      <form className="form-stack" onSubmit={handleSubmit}>
        {formError && <div className="error-banner" role="alert">{formError}</div>}

        {availableDraft && !hasUserEdited && (
          <DraftResumeBanner
            savedAt={availableDraft.savedAt}
            onResume={handleResumeDraft}
            onDiscard={() => { clearDraft(userId, EXPENSE_DRAFT_SCOPE); setAvailableDraft(null); }}
          />
        )}

        <ExpenseFormFields
          idPrefix="expense"
          amount={amount}
          category={category}
          store={store}
          location={location}
          odometer={odometer}
          fuelGallons={fuelGallons}
          isFullTank={isFullTank}
          expenseDate={expenseDate}
          storeSuggestions={storeSuggestions}
          locationSuggestions={locationSuggestions}
          onAmountChange={(val) => { setHasUserEdited(true); setAmount(val); }}
          onCategoryChange={(next) => { setHasUserEdited(true); setCategory(next); }}
          onStoreChange={(val) => { setHasUserEdited(true); setStore(val); }}
          onLocationChange={(val) => { setHasUserEdited(true); setLocation(val); }}
          onOdometerChange={(val) => { setHasUserEdited(true); setOdometer(val); }}
          onFuelGallonsChange={(val) => { setHasUserEdited(true); setFuelGallons(val); }}
          onFullTankChange={(val) => { setHasUserEdited(true); setIsFullTank(val); }}
          onDateChange={(val) => { setHasUserEdited(true); setDateTouched(true); setExpenseDate(val); }}
        />

        {category !== 'non_car' && (
          <VehiclePickerField id="expense-vehicle" vehicles={vehicles} value={vehicleId} onChange={setVehicleId} />
        )}

        <div className="field">
          <label htmlFor="expense-notes">Notes (Optional)</label>
          <input id="expense-notes" type="text" maxLength={500} placeholder="Receipt note…" value={notes} onChange={(e) => { setHasUserEdited(true); setNotes(e.target.value); }} />
        </div>

        <div className="field">
          <label htmlFor="expense-receipt-input">Receipt Photo (Optional)</label>
          <input ref={fileInputRef} id="expense-receipt-input" type="file" accept="image/jpeg,image/png,image/webp" className="sr-only-input" onChange={handleReceiptChange} />
          {receiptPreviewUrl ? (
            <div className="receipt-preview">
              <img src={receiptPreviewUrl} alt="Selected receipt preview" className="receipt-thumb" />
              <div className="receipt-actions">
                <button type="button" className="btn-secondary" onClick={() => fileInputRef.current?.click()} disabled={saving}>Replace</button>
                <button type="button" className="btn-ghost danger" onClick={clearPendingReceipt} disabled={saving}>Remove</button>
              </div>
            </div>
          ) : (
            <div>
              <button type="button" className="btn-secondary" onClick={() => fileInputRef.current?.click()} disabled={saving}>
                <ReceiptIcon />
                Attach Receipt
              </button>
            </div>
          )}
        </div>

        <button className="btn-primary btn-block" type="submit" disabled={saving}>
          {saving ? 'Saving…' : 'Save Expense'}
        </button>
      </form>
    </section>
  );
}
