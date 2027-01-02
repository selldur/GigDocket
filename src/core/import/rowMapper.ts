/**
 * Row mapping and validation for CSV imports with optional bulk default
 * overrides, per-row field overrides, and user-scoped vehicle lookup.
 *
 * Shared by both dry-run preview and atomic commit so what Step 3 shows is
 * guaranteed to be what gets written to SQLite.
 */
import { EXPENSE_CATEGORIES } from '../validation.js';
import type { ExpenseCategory, NewExpenseInput, NewShiftInput } from '../types.js';
import type { Vehicle } from '../vehicleTypes.js';
import {
  EXPENSE_FIELDS,
  SHIFT_FIELDS,
  normalizeDate,
  parseMoneyToCents,
  parseNumberValue,
  type ColumnMapping,
  type ImportEntityType,
  type ParsedCsvRow,
} from './csv.js';

/** Fallback values applied only to rows missing that column (non-destructive). */
export interface ImportDefaults {
  readonly platform?: string;
  readonly category?: string;
  readonly vehicleId?: string | null;
}

/** Per-row canonical field overrides keyed by stringified `rowIndex`. */
export type ImportRowOverrides = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** User-scoped vehicle lookup supporting exact ID and case-insensitive name matches. */
export interface VehicleLookup {
  readonly byId: ReadonlyMap<string, Vehicle>;
  readonly byLowerName: ReadonlyMap<string, Vehicle>;
}

/** Counts of rows missing bulk-fillable fields (independent of active defaults). */
export interface ImportMissingCounts {
  readonly platform: number;
  readonly category: number;
  readonly vehicle: number;
}

export interface MapRowsOptions {
  readonly defaults?: ImportDefaults;
  readonly rowOverrides?: ImportRowOverrides;
  readonly vehicleLookup?: VehicleLookup;
}

export interface MappedRow {
  readonly rowIndex: number;
  readonly values: readonly string[];
  readonly effectiveValues: Readonly<Record<string, string>>;
  readonly defaultedFields: readonly string[];
  readonly resolvedVehicleId: string | null;
  readonly input: NewShiftInput | NewExpenseInput;
  readonly errors: readonly string[];
  readonly fieldErrors: Readonly<Record<string, readonly string[]>>;
  /** Stable identity for duplicate detection (date + key fields). */
  readonly duplicateKey: string;
}

const EXPENSE_CATEGORY_SET = new Set<string>(EXPENSE_CATEGORIES);

/** Builds a user-scoped lookup map for matching vehicles by ID or name. */
export function buildVehicleLookup(vehicles: readonly Vehicle[]): VehicleLookup {
  const byId = new Map<string, Vehicle>();
  const byLowerName = new Map<string, Vehicle>();
  for (const vehicle of vehicles) {
    byId.set(vehicle.id, vehicle);
    const key = vehicle.name.trim().toLowerCase();
    // Prefer active / first-listed vehicle if archived vehicles share a name.
    if (key && !byLowerName.has(key)) {
      byLowerName.set(key, vehicle);
    }
  }
  return { byId, byLowerName };
}

/** Normalizes a raw CSV or edited category string to a valid ExpenseCategory. */
export function normalizeExpenseCategory(raw: string | undefined): ExpenseCategory | undefined {
  const normalized = raw
    ?.trim()
    .toLowerCase()
    .replace(/[\s\-&/]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return normalized && EXPENSE_CATEGORY_SET.has(normalized)
    ? (normalized as ExpenseCategory)
    : undefined;
}

function csvValueFor(
  mapping: ColumnMapping,
  row: ParsedCsvRow,
  headers: readonly string[],
  field: string,
): string | undefined {
  const header = mapping[field];
  if (!header) return undefined;
  const index = headers.indexOf(header);
  return index >= 0 ? row.values[index] : undefined;
}

function hasOwn(obj: Readonly<Record<string, string>> | undefined, key: string): boolean {
  return obj !== undefined && Object.prototype.hasOwnProperty.call(obj, key);
}

function defaultForField(
  field: string,
  entityType: ImportEntityType,
  defaults: ImportDefaults | undefined,
): string | undefined {
  if (!defaults) return undefined;
  if (field === 'platform' && entityType === 'shift') {
    const trimmed = defaults.platform?.trim();
    return trimmed ? trimmed : undefined;
  }
  if (field === 'category' && entityType === 'expense') {
    const trimmed = defaults.category?.trim();
    return trimmed ? trimmed : undefined;
  }
  if (field === 'vehicle') {
    const trimmed = defaults.vehicleId?.trim();
    return trimmed ? trimmed : undefined;
  }
  return undefined;
}

interface ResolvedField {
  readonly value: string;
  readonly defaulted: boolean;
}

function resolveField(
  field: string,
  entityType: ImportEntityType,
  row: ParsedCsvRow,
  headers: readonly string[],
  mapping: ColumnMapping,
  rowOverride: Readonly<Record<string, string>> | undefined,
  defaults: ImportDefaults | undefined,
): ResolvedField {
  if (hasOwn(rowOverride, field)) {
    return { value: rowOverride?.[field] ?? '', defaulted: false };
  }
  const csvVal = csvValueFor(mapping, row, headers, field) ?? '';
  if (csvVal.trim() !== '') {
    return { value: csvVal, defaulted: false };
  }
  const fallback = defaultForField(field, entityType, defaults);
  if (fallback !== undefined) {
    return { value: fallback, defaulted: true };
  }
  return { value: csvVal, defaulted: false };
}

function parseBool(raw: string | undefined): boolean | null {
  if (raw === undefined) return null;
  const v = raw.trim().toLowerCase();
  if (['1', 'true', 'yes', 'y', 'full'].includes(v)) return true;
  if (['0', 'false', 'no', 'n', 'partial'].includes(v)) return false;
  return null;
}

function pushError(
  errors: string[],
  fieldErrors: Record<string, string[]>,
  field: string,
  message: string,
): void {
  errors.push(message);
  const list = fieldErrors[field];
  if (list) list.push(message);
  else fieldErrors[field] = [message];
}

function resolveVehicle(
  rawVehicle: string,
  lookup: VehicleLookup | undefined,
  errors: string[],
  fieldErrors: Record<string, string[]>,
): { vehicleId: string | null; displayValue: string } {
  const trimmed = rawVehicle.trim();
  if (!trimmed) return { vehicleId: null, displayValue: '' };
  const matched =
    lookup?.byId.get(trimmed) ?? lookup?.byLowerName.get(trimmed.toLowerCase());
  if (!matched) {
    pushError(errors, fieldErrors, 'vehicle', `Unknown vehicle "${trimmed}"`);
    return { vehicleId: null, displayValue: rawVehicle };
  }
  return { vehicleId: matched.id, displayValue: matched.id };
}

/**
 * Counts how many rows are missing bulk-fillable fields (`platform`, `category`,
 * `vehicle`) in the CSV before active defaults are applied.
 */
export function countMissingFields(
  rows: readonly ParsedCsvRow[],
  headers: readonly string[],
  mapping: ColumnMapping,
  entityType: ImportEntityType,
  rowOverrides?: ImportRowOverrides,
): ImportMissingCounts {
  let platform = 0;
  let category = 0;
  let vehicle = 0;

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    if (!row) continue;
    const override = rowOverrides?.[String(rowIndex)];
    const vehicleVal = resolveField('vehicle', entityType, row, headers, mapping, override, undefined).value;
    if (!vehicleVal.trim() && !hasOwn(override, 'vehicle')) vehicle += 1;

    if (entityType === 'shift') {
      const val = resolveField('platform', entityType, row, headers, mapping, override, undefined).value;
      if (!val.trim() && !hasOwn(override, 'platform')) platform += 1;
    } else {
      const val = resolveField('category', entityType, row, headers, mapping, override, undefined).value;
      if (!val.trim() && !hasOwn(override, 'category')) category += 1;
    }
  }

  return { platform, category, vehicle };
}

/** Map every parsed row to a validated input, collecting per-row and per-field errors. */
export function mapRows(
  rows: readonly ParsedCsvRow[],
  headers: readonly string[],
  mapping: ColumnMapping,
  entityType: ImportEntityType,
  options: MapRowsOptions = {},
): MappedRow[] {
  const allowed = entityType === 'shift' ? SHIFT_FIELDS : EXPENSE_FIELDS;
  return rows.map((row, rowIndex) => {
    const errors: string[] = [];
    const fieldErrors: Record<string, string[]> = {};
    for (const field of allowed) {
      const mappedHeader = mapping[field];
      if (mappedHeader && !headers.includes(mappedHeader)) {
        errors.push(`Mapped column "${mappedHeader}" is not in the file header`);
      }
    }
    const rowOverride = options.rowOverrides?.[String(rowIndex)];
    if (entityType === 'shift') {
      return mapShiftRow(row, rowIndex, headers, mapping, rowOverride, options, errors, fieldErrors);
    }
    return mapExpenseRow(row, rowIndex, headers, mapping, rowOverride, options, errors, fieldErrors);
  });
}

function mapShiftRow(
  row: ParsedCsvRow,
  rowIndex: number,
  headers: readonly string[],
  mapping: ColumnMapping,
  rowOverride: Readonly<Record<string, string>> | undefined,
  options: MapRowsOptions,
  errors: string[],
  fieldErrors: Record<string, string[]>,
): MappedRow {
  const effectiveValues: Record<string, string> = {};
  const defaultedFields: string[] = [];
  const get = (field: string): string => {
    const resolved = resolveField(field, 'shift', row, headers, mapping, rowOverride, options.defaults);
    effectiveValues[field] = resolved.value;
    if (resolved.defaulted) defaultedFields.push(field);
    return resolved.value;
  };

  const date = normalizeDate(get('date'));
  if (!date) pushError(errors, fieldErrors, 'date', 'Missing or invalid date');

  const platform = get('platform').trim();
  if (!platform) pushError(errors, fieldErrors, 'platform', 'Platform is required');

  const startOdometer = parseNumberValue(get('startOdometer'));
  const endOdometer = parseNumberValue(get('endOdometer'));
  if (startOdometer === null) pushError(errors, fieldErrors, 'startOdometer', 'Start odometer is required');
  if (endOdometer === null) pushError(errors, fieldErrors, 'endOdometer', 'End odometer is required');
  if (startOdometer !== null && endOdometer !== null && endOdometer <= startOdometer) {
    pushError(errors, fieldErrors, 'endOdometer', 'End odometer must be greater than start odometer');
  }

  const grossCents = parseMoneyToCents(get('gross'));
  if (grossCents === null || grossCents < 0) {
    pushError(errors, fieldErrors, 'gross', 'Gross pay must be a non-negative amount');
  }
  const tipsCents = parseMoneyToCents(get('tips'));
  if (tipsCents !== null && tipsCents < 0) {
    pushError(errors, fieldErrors, 'tips', 'Tips cannot be negative');
  }

  const stopsRaw = parseNumberValue(get('stops'));
  if (stopsRaw !== null && (!Number.isInteger(stopsRaw) || stopsRaw < 0)) {
    pushError(errors, fieldErrors, 'stops', 'Stops must be a whole number');
  }

  const vehicleResolved = resolveVehicle(get('vehicle'), options.vehicleLookup, errors, fieldErrors);
  effectiveValues.vehicle = vehicleResolved.displayValue;

  const notes = get('notes').trim();

  const input: NewShiftInput = {
    shiftDate: date ?? '',
    platform,
    startOdometer: startOdometer ?? 0,
    endOdometer: endOdometer ?? 0,
    grossCents: grossCents ?? 0,
    ...(tipsCents !== null ? { tipsCents } : {}),
    ...(stopsRaw !== null && Number.isInteger(stopsRaw) && stopsRaw >= 0 ? { stopsCount: stopsRaw } : {}),
    ...(vehicleResolved.vehicleId !== null ? { vehicleId: vehicleResolved.vehicleId } : {}),
    notes,
  };

  return {
    rowIndex,
    values: row.values,
    effectiveValues,
    defaultedFields,
    resolvedVehicleId: vehicleResolved.vehicleId,
    input,
    errors,
    fieldErrors,
    duplicateKey: `shift|${date ?? ''}|${platform}|${startOdometer ?? ''}|${endOdometer ?? ''}|${grossCents ?? ''}`,
  };
}

function mapExpenseRow(
  row: ParsedCsvRow,
  rowIndex: number,
  headers: readonly string[],
  mapping: ColumnMapping,
  rowOverride: Readonly<Record<string, string>> | undefined,
  options: MapRowsOptions,
  errors: string[],
  fieldErrors: Record<string, string[]>,
): MappedRow {
  const effectiveValues: Record<string, string> = {};
  const defaultedFields: string[] = [];
  const get = (field: string): string => {
    const resolved = resolveField(field, 'expense', row, headers, mapping, rowOverride, options.defaults);
    effectiveValues[field] = resolved.value;
    if (resolved.defaulted) defaultedFields.push(field);
    return resolved.value;
  };

  const date = normalizeDate(get('date'));
  if (!date) pushError(errors, fieldErrors, 'date', 'Missing or invalid date');

  const category = normalizeExpenseCategory(get('category'));
  if (!category) {
    pushError(errors, fieldErrors, 'category', `Category must be one of: ${EXPENSE_CATEGORIES.join(', ')}`);
  }

  const amountCents = parseMoneyToCents(get('amount'));
  if (amountCents === null || amountCents <= 0) {
    pushError(errors, fieldErrors, 'amount', 'Amount must be greater than zero');
  }

  const store = get('store').trim();
  const location = get('location').trim();
  const odometer = parseNumberValue(get('odometer'));
  const fuelGallons = parseNumberValue(get('fuelGallons'));
  const isFullTank = parseBool(get('isFullTank'));

  if ((category === 'fuel' || category === 'maintenance') && odometer === null) {
    pushError(errors, fieldErrors, 'odometer', 'Odometer reading is required for fuel and maintenance expenses');
  }
  if (category === 'fuel' && fuelGallons === null) {
    pushError(errors, fieldErrors, 'fuelGallons', 'Fuel bought (gallons) is required for fuel expenses');
  }

  const vehicleResolved = resolveVehicle(get('vehicle'), options.vehicleLookup, errors, fieldErrors);
  effectiveValues.vehicle = vehicleResolved.displayValue;

  const notes = get('notes').trim();

  const input: NewExpenseInput = {
    expenseDate: date ?? '',
    category: category ?? 'other',
    amountCents: amountCents ?? 0,
    store,
    location,
    ...(odometer !== null ? { odometer } : {}),
    ...(fuelGallons !== null ? { fuelGallons } : {}),
    ...(isFullTank !== null ? { isFullTank } : {}),
    ...(vehicleResolved.vehicleId !== null ? { vehicleId: vehicleResolved.vehicleId } : {}),
    notes,
  };

  return {
    rowIndex,
    values: row.values,
    effectiveValues,
    defaultedFields,
    resolvedVehicleId: vehicleResolved.vehicleId,
    input,
    errors,
    fieldErrors,
    duplicateKey: `expense|${date ?? ''}|${category ?? ''}|${amountCents ?? ''}|${store}`,
  };
}
