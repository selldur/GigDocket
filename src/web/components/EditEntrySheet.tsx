import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { api, ApiError } from '../api/client.js';
import type { EditTarget, Expense, ExpenseCategory, ReceiptMetadata, Vehicle } from '../api/types.js';
import {
  buildShiftTimestamps,
  formatLocalTime,
  localDateFromIsoTimestamp,
  parseStopsInput,
} from '../utils/format.js';
import { resizeReceiptImage } from '../utils/imageResize.js';
import { BottomSheet } from './BottomSheet.js';
import { EditReceiptField } from './EditReceiptField.js';
import { EditShiftFields } from './EditShiftFields.js';
import { ExpenseFormFields, validateExpenseFormInput } from './ExpenseFormFields.js';
import { CloseIcon } from './Icons.js';
import {
  validateShiftPayInput,
  type SplitLegDraft,
} from './ShiftSplitsEditor.js';
import { VehiclePickerField } from './VehiclePickerField.js';

interface EditEntrySheetProps {
  readonly target: EditTarget | null;
  readonly vehicles: readonly Vehicle[];
  readonly onClose: () => void;
  readonly onSaved: (target: EditTarget) => void;
  readonly onExpenseUpdated?: (expense: Expense) => void;
}

/**
 * Bottom sheet for editing an existing shift or expense record, including
 * replacing or removing attached expense receipt photos.
 */
export function EditEntrySheet({
  target,
  vehicles,
  onClose,
  onSaved,
  onExpenseUpdated,
}: EditEntrySheetProps) {
  const [shiftDate, setShiftDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [platform, setPlatform] = useState('');
  const [startOdo, setStartOdo] = useState('');
  const [endOdo, setEndOdo] = useState('');
  const [gross, setGross] = useState('');
  const [tips, setTips] = useState('');
  const [stops, setStops] = useState('');
  const [splitRows, setSplitRows] = useState<SplitLegDraft[]>([]);

  const [expenseDate, setExpenseDate] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('fuel');
  const [amount, setAmount] = useState('');
  const [store, setStore] = useState('');
  const [location, setLocation] = useState('');
  const [odometer, setOdometer] = useState('');
  const [fuelGallons, setFuelGallons] = useState('');
  const [isFullTank, setIsFullTank] = useState(true);
  const [receipt, setReceipt] = useState<ReceiptMetadata | null>(null);
  const [receiptBusy, setReceiptBusy] = useState(false);

  const [notes, setNotes] = useState('');
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const receiptInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!target) return;
    setError(null);
    if (target.kind === 'shift') {
      const { shift } = target;
      setShiftDate(
        (shift.startedAt ? localDateFromIsoTimestamp(shift.startedAt) : null) ??
          shift.shiftDate,
      );
      setStartTime(shift.startedAt ? formatLocalTime(shift.startedAt) : '');
      setEndTime(shift.endedAt ? formatLocalTime(shift.endedAt) : '');
      setPlatform(shift.platform);
      setStartOdo(String(shift.startOdometer));
      setEndOdo(String(shift.endOdometer));
      setGross((shift.grossCents / 100).toFixed(2));
      setTips(shift.tipsCents > 0 ? (shift.tipsCents / 100).toFixed(2) : '');
      setStops(shift.stopsCount !== null ? String(shift.stopsCount) : '');
      setSplitRows(
        shift.splits && shift.splits.length >= 2
          ? shift.splits.map((leg) => ({
              platform: leg.platform,
              gross: (leg.grossCents / 100).toFixed(2),
              tips: leg.tipsCents > 0 ? (leg.tipsCents / 100).toFixed(2) : '',
            }))
          : [],
      );
      setNotes(shift.notes);
      setVehicleId(shift.vehicleId ?? null);
    } else {
      const { expense } = target;
      setExpenseDate(expense.expenseDate);
      setCategory(expense.category);
      setAmount((expense.amountCents / 100).toFixed(2));
      setStore(expense.store);
      setLocation(expense.location);
      setOdometer(expense.odometer !== null ? String(expense.odometer) : '');
      setFuelGallons(expense.fuelGallons !== null ? String(expense.fuelGallons) : '');
      setIsFullTank(expense.isFullTank !== false);
      setReceipt(expense.receipt);
      setNotes(expense.notes);
      setVehicleId(expense.vehicleId ?? null);
    }
  }, [target]);

  const editTimestamps =
    target?.kind === 'shift' && startTime.trim() !== '' && endTime.trim() !== ''
      ? buildShiftTimestamps(shiftDate, startTime, endTime)
      : null;

  async function handleReceiptUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !target || target.kind !== 'expense') return;

    setError(null);
    setReceiptBusy(true);
    try {
      const resized = await resizeReceiptImage(file);
      const res = await api.uploadExpenseReceipt(target.expense.id, resized);
      setReceipt(res.receipt);
      onExpenseUpdated?.({ ...target.expense, receipt: res.receipt });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not upload receipt.');
    } finally {
      setReceiptBusy(false);
    }
  }

  async function handleRemoveReceipt() {
    if (!target || target.kind !== 'expense') return;
    setError(null);
    setReceiptBusy(true);
    try {
      await api.deleteExpenseReceipt(target.expense.id);
      setReceipt(null);
      onExpenseUpdated?.({ ...target.expense, receipt: null });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not remove receipt.');
    } finally {
      setReceiptBusy(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!target) return;
    setError(null);

    if (target.kind === 'shift') {
      await submitShift(target);
      return;
    }
    await submitExpense(target);
  }

  async function submitShift(shiftTarget: Extract<EditTarget, { kind: 'shift' }>) {
    const s = Number(startOdo);
    const end = Number(endOdo);
    if (!Number.isFinite(s) || !Number.isFinite(end) || end <= s) {
      setError('End odometer must be greater than start odometer.');
      return;
    }
    const pay = validateShiftPayInput(platform, gross, tips, splitRows);
    if (!pay.ok) {
      setError(pay.error);
      return;
    }
    const stopsCount = parseStopsInput(stops);
    if (stopsCount === 'invalid') {
      setError('Enter a valid whole number of stops (0–10,000) or leave it blank.');
      return;
    }
    const hasStart = startTime.trim() !== '';
    const hasEnd = endTime.trim() !== '';
    if (hasStart !== hasEnd) {
      setError('Enter both start and end time, or leave both blank.');
      return;
    }
    if (hasStart && hasEnd && !editTimestamps) {
      setError('Enter a valid date, start time, and end time.');
      return;
    }

    setSaving(true);
    try {
      const res = await api.updateShift(shiftTarget.shift.id, {
        shiftDate,
        platform: pay.platform,
        startOdometer: s,
        endOdometer: end,
        grossCents: pay.grossCents,
        tipsCents: pay.tipsCents,
        stopsCount,
        ...(pay.splits ? { splits: pay.splits } : { splits: [] }),
        vehicleId,
        notes: notes.trim() || undefined,
        ...(editTimestamps
          ? { startedAt: editTimestamps.startedAt, endedAt: editTimestamps.endedAt }
          : {}),
      });
      onSaved({ kind: 'shift', shift: res.shift });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update shift.');
    } finally {
      setSaving(false);
    }
  }

  async function submitExpense(expenseTarget: Extract<EditTarget, { kind: 'expense' }>) {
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
      setError(validated.error);
      return;
    }

    setSaving(true);
    try {
      const res = await api.updateExpense(expenseTarget.expense.id, {
        ...validated.payload,
        vehicleId: category === 'non_car' ? null : vehicleId,
      });
      onSaved({ kind: 'expense', expense: res.expense });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update expense.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <BottomSheet
      open={target !== null}
      titleId="edit-entry-sheet-title"
      onClose={onClose}
      header={
        <>
          <h2 id="edit-entry-sheet-title">
            {target?.kind === 'shift' ? 'Edit Shift' : 'Edit Expense'}
          </h2>
          <button
            type="button"
            className="btn-ghost"
            aria-label="Close edit dialog"
            title="Close (Esc)"
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </>
      }
    >
      {target && (
        <form className="form-stack" onSubmit={(e) => void handleSubmit(e)}>
          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}

          {target.kind === 'shift' ? (
            <EditShiftFields
              startOdo={startOdo}
              endOdo={endOdo}
              platform={platform}
              gross={gross}
              tips={tips}
              stops={stops}
              splitRows={splitRows}
              shiftDate={shiftDate}
              startTime={startTime}
              endTime={endTime}
              editTimestamps={editTimestamps}
              onStartOdoChange={setStartOdo}
              onEndOdoChange={setEndOdo}
              onPlatformChange={setPlatform}
              onGrossChange={setGross}
              onTipsChange={setTips}
              onStopsChange={setStops}
              onSplitRowsChange={setSplitRows}
              onShiftDateChange={setShiftDate}
              onStartTimeChange={setStartTime}
              onEndTimeChange={setEndTime}
            />
          ) : (
            <>
              <ExpenseFormFields
                idPrefix="edit-expense"
                amount={amount}
                category={category}
                store={store}
                location={location}
                odometer={odometer}
                fuelGallons={fuelGallons}
                isFullTank={isFullTank}
                expenseDate={expenseDate}
                onAmountChange={setAmount}
                onCategoryChange={setCategory}
                onStoreChange={setStore}
                onLocationChange={setLocation}
                onOdometerChange={setOdometer}
                onFuelGallonsChange={setFuelGallons}
                onFullTankChange={setIsFullTank}
                onDateChange={setExpenseDate}
              />
              <EditReceiptField
                expenseId={target.expense.id}
                receipt={receipt}
                receiptBusy={receiptBusy}
                saving={saving}
                receiptInputRef={receiptInputRef}
                onUpload={handleReceiptUpload}
                onRemove={handleRemoveReceipt}
              />
            </>
          )}

          {(target.kind === 'shift' || category !== 'non_car') && (
            <VehiclePickerField
              id="edit-entry-vehicle"
              vehicles={vehicles}
              value={vehicleId}
              allowNone
              onChange={setVehicleId}
            />
          )}

          <div className="field">
            <label htmlFor="edit-notes">Notes (Optional)</label>
            <input
              id="edit-notes"
              type="text"
              maxLength={500}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          <button
            className="btn-primary btn-block"
            type="submit"
            disabled={saving}
          >
            {saving ? 'Saving…' : 'Save Changes'}
          </button>
        </form>
      )}
    </BottomSheet>
  );
}
