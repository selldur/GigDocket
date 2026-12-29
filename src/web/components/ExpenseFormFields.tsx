import type { ExpenseCategory } from '../api/types.js';
import {
  EXPENSE_CATEGORY_LABELS,
  formatPricePerGallon,
  parseDecimalInput,
  parseDollarsToCents,
} from '../utils/format.js';

/** Ordered list of all supported expense categories for select inputs. */
export const EXPENSE_CATEGORY_OPTIONS: readonly ExpenseCategory[] = [
  'fuel',
  'maintenance',
  'parking_tolls',
  'supplies',
  'phone',
  'insurance',
  'non_car',
  'other',
];

/** Type guard for expense category select values. */
export function isExpenseCategory(value: string): value is ExpenseCategory {
  return EXPENSE_CATEGORY_OPTIONS.some((category) => category === value);
}

interface ExpenseFormFieldsProps {
  readonly idPrefix: string;
  readonly amount: string;
  readonly category: ExpenseCategory;
  readonly store: string;
  readonly location: string;
  readonly odometer: string;
  readonly fuelGallons: string;
  readonly isFullTank: boolean;
  readonly expenseDate: string;
  readonly storeSuggestions?: readonly string[];
  readonly locationSuggestions?: readonly string[];
  readonly onAmountChange: (value: string) => void;
  readonly onCategoryChange: (value: ExpenseCategory) => void;
  readonly onStoreChange: (value: string) => void;
  readonly onLocationChange: (value: string) => void;
  readonly onOdometerChange: (value: string) => void;
  readonly onFuelGallonsChange: (value: string) => void;
  readonly onFullTankChange: (value: boolean) => void;
  readonly onDateChange: (value: string) => void;
}

/** Shared expense form fields used by both Log Expense and Edit Expense. */
export function ExpenseFormFields({
  idPrefix,
  amount,
  category,
  store,
  location,
  odometer,
  fuelGallons,
  isFullTank,
  expenseDate,
  storeSuggestions = [],
  locationSuggestions = [],
  onAmountChange,
  onCategoryChange,
  onStoreChange,
  onLocationChange,
  onOdometerChange,
  onFuelGallonsChange,
  onFullTankChange,
  onDateChange,
}: ExpenseFormFieldsProps) {
  const isNonCar = category === 'non_car';
  const isFuel = category === 'fuel';

  const parsedAmountCents = parseDollarsToCents(amount);
  const parsedGallons = parseDecimalInput(fuelGallons);
  const pricePerGallon =
    isFuel && parsedAmountCents !== null && parsedGallons !== null
      ? formatPricePerGallon(parsedAmountCents, parsedGallons)
      : null;

  const storeListId = `${idPrefix}-store-list`;
  const locationListId = `${idPrefix}-location-list`;

  return (
    <>
      <div className="form-row-2">
        <div className="field">
          <label htmlFor={`${idPrefix}-amount`}>Amount ($)</label>
          <input
            id={`${idPrefix}-amount`}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            required
            placeholder="0.00"
            value={amount}
            onChange={(e) => onAmountChange(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor={`${idPrefix}-category`}>Category</label>
          <select
            id={`${idPrefix}-category`}
            value={category}
            onChange={(e) => {
              const next = e.target.value;
              if (isExpenseCategory(next)) {
                onCategoryChange(next);
              }
            }}
          >
            {EXPENSE_CATEGORY_OPTIONS.map((key) => (
              <option key={key} value={key}>
                {EXPENSE_CATEGORY_LABELS[key]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="form-row-2">
        <div className="field">
          <label htmlFor={`${idPrefix}-store`}>Store (Optional)</label>
          <input
            id={`${idPrefix}-store`}
            type="text"
            maxLength={100}
            list={storeSuggestions.length > 0 ? storeListId : undefined}
            placeholder="Shell, AutoZone…"
            value={store}
            onChange={(e) => onStoreChange(e.target.value)}
          />
          {storeSuggestions.length > 0 && (
            <datalist id={storeListId}>
              {storeSuggestions.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          )}
        </div>
        <div className="field">
          <label htmlFor={`${idPrefix}-location`}>Location (Optional)</label>
          <input
            id={`${idPrefix}-location`}
            type="text"
            maxLength={150}
            list={locationSuggestions.length > 0 ? locationListId : undefined}
            placeholder="Main St, Downtown…"
            value={location}
            onChange={(e) => onLocationChange(e.target.value)}
          />
          {locationSuggestions.length > 0 && (
            <datalist id={locationListId}>
              {locationSuggestions.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          )}
        </div>
      </div>

      {!isNonCar && (
        <>
          <div className={isFuel ? 'form-row-2' : undefined}>
            <div className="field">
              <label htmlFor={`${idPrefix}-odometer`}>Odometer</label>
              <input
                id={`${idPrefix}-odometer`}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                required
                placeholder="Enter current odometer"
                value={odometer}
                onChange={(e) => onOdometerChange(e.target.value)}
              />
            </div>

            {isFuel && (
              <div className="field">
                <label htmlFor={`${idPrefix}-fuel-gallons`}>
                  Fuel Bought (gal)
                </label>
                <input
                  id={`${idPrefix}-fuel-gallons`}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  required
                  placeholder="0.000"
                  value={fuelGallons}
                  onChange={(e) => onFuelGallonsChange(e.target.value)}
                />
              </div>
            )}
          </div>

          {isFuel && (
            <div className="irs-row">
              <div>
                <div className="row-title">
                  {isFullTank ? 'Full Tank' : 'Partial Fill-Up'}
                </div>
                <div className="row-sub">
                  {isFullTank
                    ? 'Filled all the way — calculates MPG on this tank'
                    : 'Top-off — combined into your next full tank'}
                </div>
              </div>
              <button
                type="button"
                className={`chip ${isFullTank ? 'active' : ''}`}
                aria-pressed={isFullTank}
                onClick={() => onFullTankChange(!isFullTank)}
              >
                {isFullTank ? 'Full Tank' : 'Partial'}
              </button>
            </div>
          )}

          {pricePerGallon && (
            <div className="distance-hint tabular" aria-live="polite">
              <span>Price per Gallon</span>
              <span>{pricePerGallon}</span>
            </div>
          )}
        </>
      )}

      <div className="field">
        <label htmlFor={`${idPrefix}-date`}>Date</label>
        <input
          id={`${idPrefix}-date`}
          type="date"
          required
          value={expenseDate}
          onChange={(e) => onDateChange(e.target.value)}
        />
      </div>
    </>
  );
}
