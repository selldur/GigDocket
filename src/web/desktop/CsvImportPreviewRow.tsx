import type {
  ExpenseCategory,
  Vehicle,
} from '../api/types.js';
import type {
  ImportEntityType,
  ImportPreviewRow,
  ImportRowOverrides,
} from '../api/importTypes.js';
import { EXPENSE_CATEGORY_LABELS } from '../utils/format.js';

const EXPENSE_CATEGORIES = Object.keys(EXPENSE_CATEGORY_LABELS) as ExpenseCategory[];

interface CsvImportPreviewRowProps {
  readonly entityType: ImportEntityType;
  readonly row: ImportPreviewRow;
  readonly included: boolean;
  readonly vehicles: readonly Vehicle[];
  readonly showVehicle: boolean;
  readonly hasActivePlatforms: boolean;
  readonly rowOverrides: ImportRowOverrides;
  readonly onChangeCell: (rowIndex: number, field: string, value: string) => void;
  readonly onToggleRow: (rowIndex: number, included: boolean) => void;
}

function hasOwn(obj: Readonly<Record<string, string>> | undefined, key: string): boolean {
  return obj !== undefined && Object.prototype.hasOwnProperty.call(obj, key);
}

function cellValue(
  row: ImportPreviewRow,
  rowOverrides: ImportRowOverrides,
  field: string,
): string {
  const override = rowOverrides[String(row.rowIndex)];
  if (hasOwn(override, field)) return override?.[field] ?? '';
  return row.effectiveValues[field] ?? '';
}

function isFieldDefaulted(
  row: ImportPreviewRow,
  rowOverrides: ImportRowOverrides,
  field: string,
): boolean {
  const override = rowOverrides[String(row.rowIndex)];
  if (hasOwn(override, field)) return false;
  return row.defaultedFields.includes(field);
}

function normalizeBoolSelect(raw: string): string {
  const v = raw.trim().toLowerCase();
  if (['1', 'true', 'yes', 'y', 'full'].includes(v)) return 'yes';
  if (['0', 'false', 'no', 'n', 'partial'].includes(v)) return 'no';
  return '';
}

function rowClassName(row: ImportPreviewRow): string {
  if (row.excluded) return 'is-excluded';
  if (row.errors.length > 0) return 'has-error';
  if (row.duplicate) return 'is-duplicate';
  return 'is-valid';
}

function normalizeCategoryKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s\-&/]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

/** Single editable row inside Step 3 of the desktop CSV import wizard. */
export function CsvImportPreviewRow({
  entityType,
  row,
  included,
  vehicles,
  showVehicle,
  hasActivePlatforms,
  rowOverrides,
  onChangeCell,
  onToggleRow,
}: CsvImportPreviewRowProps) {
  const cellProps = (field: string, label: string, extraClass?: string) => {
    const errs = row.excluded ? undefined : row.fieldErrors[field];
    const invalid = Boolean(errs && errs.length > 0);
    const defaulted = isFieldDefaulted(row, rowOverrides, field);
    const classes = ['import-cell-input'];
    if (defaulted) classes.push('is-defaulted');
    if (extraClass) classes.push(extraClass);
    return {
      className: classes.join(' '),
      'aria-label': `Row ${row.rowIndex + 1} ${label}`,
      'aria-invalid': invalid || undefined,
      title: invalid
        ? errs?.join('; ')
        : defaulted
          ? `${label} (filled from default)`
          : label,
    };
  };

  const textCell = (
    field: string,
    label: string,
    options?: { inputMode?: 'numeric' | 'decimal'; list?: string; extraClass?: string },
  ) => (
    <td>
      <input
        {...cellProps(field, label, options?.extraClass)}
        type="text"
        inputMode={options?.inputMode}
        list={options?.list}
        value={cellValue(row, rowOverrides, field)}
        onChange={(e) => onChangeCell(row.rowIndex, field, e.target.value)}
      />
    </td>
  );

  const renderCategoryCell = () => {
    const raw = cellValue(row, rowOverrides, 'category');
    const normalized = normalizeCategoryKey(raw);
    const isKnown = EXPENSE_CATEGORIES.includes(normalized as ExpenseCategory);
    const selectVal = raw ? (isKnown ? normalized : raw) : '';
    return (
      <td>
        <select
          {...cellProps('category', 'Category', 'col-select')}
          value={selectVal}
          onChange={(e) => onChangeCell(row.rowIndex, 'category', e.target.value)}
        >
          <option value="">— Choose —</option>
          {EXPENSE_CATEGORIES.map((cat) => (
            <option key={cat} value={cat}>{EXPENSE_CATEGORY_LABELS[cat]}</option>
          ))}
          {raw && !isKnown && <option value={raw}>{raw} (invalid)</option>}
        </select>
      </td>
    );
  };

  const renderVehicleCell = () => {
    const value = cellValue(row, rowOverrides, 'vehicle');
    const lower = value.trim().toLowerCase();
    const matchedId = vehicles.find(
      (v) => v.id === value || v.name.trim().toLowerCase() === lower,
    )?.id;
    const selectVal = value ? (matchedId ?? value) : '';
    return (
      <td>
        <select
          {...cellProps('vehicle', 'Vehicle', 'col-select')}
          value={selectVal}
          onChange={(e) => onChangeCell(row.rowIndex, 'vehicle', e.target.value)}
        >
          <option value="">— None —</option>
          {vehicles.map((v) => (
            <option key={v.id} value={v.id}>{v.name}</option>
          ))}
          {value && !matchedId && <option value={value}>{value} (unknown)</option>}
        </select>
      </td>
    );
  };

  return (
    <tr className={rowClassName(row)}>
      <td className="col-check">
        <input
          type="checkbox"
          aria-label={`Include row ${row.rowIndex + 1}`}
          checked={included}
          onChange={(e) => onToggleRow(row.rowIndex, e.target.checked)}
        />
      </td>
      <td className="col-row tabular">{row.rowIndex + 1}</td>
      {textCell('date', 'Date', { inputMode: 'numeric' })}
      {entityType === 'shift' ? (
        <>
          {textCell('platform', 'Platform', {
            list: hasActivePlatforms ? 'import-default-platforms' : undefined,
          })}
          {textCell('startOdometer', 'Start odometer', { inputMode: 'decimal', extraClass: 'col-num' })}
          {textCell('endOdometer', 'End odometer', { inputMode: 'decimal', extraClass: 'col-num' })}
          {textCell('gross', 'Gross pay', { inputMode: 'decimal', extraClass: 'col-num' })}
          {textCell('tips', 'Tips', { inputMode: 'decimal', extraClass: 'col-num' })}
          {textCell('stops', 'Stops', { inputMode: 'numeric', extraClass: 'col-num-sm' })}
        </>
      ) : (
        <>
          {renderCategoryCell()}
          {textCell('amount', 'Amount', { inputMode: 'decimal', extraClass: 'col-num' })}
          {textCell('store', 'Store')}
          {textCell('odometer', 'Odometer', { inputMode: 'decimal', extraClass: 'col-num' })}
          {textCell('fuelGallons', 'Fuel gallons', { inputMode: 'decimal', extraClass: 'col-num-sm' })}
          <td>
            <select
              {...cellProps('isFullTank', 'Full tank', 'col-num-sm')}
              value={normalizeBoolSelect(cellValue(row, rowOverrides, 'isFullTank'))}
              onChange={(e) => onChangeCell(row.rowIndex, 'isFullTank', e.target.value)}
            >
              <option value="">—</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </td>
        </>
      )}
      {showVehicle && renderVehicleCell()}
      {textCell('notes', 'Notes', { extraClass: 'col-notes' })}
      <td className="col-status">
        {row.excluded
          ? '⊘ Excluded'
          : row.errors.length > 0
            ? `✕ ${row.errors.join('; ')}`
            : row.duplicate
              ? `⚠ Duplicate — ${row.duplicateReason ?? 'skipped'}`
              : '✓ Ready'}
      </td>
    </tr>
  );
}
