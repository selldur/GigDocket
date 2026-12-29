import type { ExpenseCategory } from '../api/types.js';

/** Default IRS standard mileage rate fallback (70 cents/mile). */
export const DEFAULT_IRS_RATE_CENTS = 70;

/** Human-readable display labels for supported expense categories. */
export const EXPENSE_CATEGORY_LABELS: Readonly<Record<ExpenseCategory, string>> = {
  fuel: 'Fuel',
  maintenance: 'Maintenance',
  parking_tolls: 'Parking & Tolls',
  supplies: 'Supplies',
  phone: 'Phone',
  insurance: 'Insurance',
  non_car: 'Non-Car',
  other: 'Other',
};

/** Ordered list of all expense categories for segmented controls and pickers. */
export const EXPENSE_CATEGORY_OPTIONS: readonly {
  readonly value: ExpenseCategory;
  readonly label: string;
}[] = [
  { value: 'fuel', label: 'Fuel' },
  { value: 'maintenance', label: 'Maintenance' },
  { value: 'parking_tolls', label: 'Parking & Tolls' },
  { value: 'supplies', label: 'Supplies' },
  { value: 'phone', label: 'Phone' },
  { value: 'insurance', label: 'Insurance' },
  { value: 'non_car', label: 'Non-Car' },
  { value: 'other', label: 'Other' },
];

/** Result returned by `buildShiftTimestamps` for overnight-aware shift times. */
export interface BuiltShiftTimestamps {
  readonly startedAt: string;
  readonly endedAt: string;
  readonly durationMinutes: number;
  readonly overnight: boolean;
}

const USD_FORMATTER = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const MONTH_SHORT_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  year: '2-digit',
  timeZone: 'UTC',
});

const DATE_DISPLAY_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

/** Format integer cents as USD currency (e.g. `1234` -> `"$12.34"`). */
export function formatCents(cents: number): string {
  const safe = Number.isFinite(cents) ? cents : 0;
  return USD_FORMATTER.format(safe / 100);
}

/** Alias for `formatCents`. */
export const formatCurrency = formatCents;

/** Format a nullable dollar rate (e.g. $/mi or $/hr) or `"—"` when unavailable. */
export function formatRate(value: number | null, unit: string): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `${USD_FORMATTER.format(value)}/${unit}`;
}

/** Format miles with up to one decimal place (numeric string without unit suffix). */
export function formatMiles(miles: number): string {
  const safe = Number.isFinite(miles) ? miles : 0;
  return safe.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

/** Format MPG with one decimal place or `"—"` when unavailable. */
export function formatMpg(mpg: number | null): string {
  if (mpg === null || !Number.isFinite(mpg)) return '—';
  return `${mpg.toFixed(1)} mpg`;
}

/** Format fuel cost per mile (e.g. `"$0.12/mi"`). */
export function formatFuelCostPerMile(costPerMile: number | null): string {
  if (costPerMile === null || !Number.isFinite(costPerMile)) return '—';
  return `${USD_FORMATTER.format(costPerMile)}/mi`;
}

/** Format price per gallon from total cents and gallons, or `null` if invalid. */
export function formatPricePerGallon(
  amountCents: number,
  gallons: number,
): string | null {
  if (!Number.isFinite(amountCents) || !Number.isFinite(gallons) || gallons <= 0) {
    return null;
  }
  const perGallon = amountCents / 100 / gallons;
  return `$${perGallon.toFixed(2)}/gal`;
}

/** Format gallons with up to two decimal places (numeric string without unit suffix). */
export function formatGallons(gallons: number): string {
  const safe = Number.isFinite(gallons) ? gallons : 0;
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 3,
  });
}

/** Format duration in minutes as compact hours and minutes (e.g. `"2h 15m"`). */
export function formatDuration(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes) || minutes < 0) return '—';
  const rounded = Math.round(minutes);
  const hrs = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hrs === 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

/** Format elapsed time from an ISO start timestamp and current ms (e.g. `"1:04:22"`). */
export function formatElapsed(startedAtIso: string, nowMs: number = Date.now()): string {
  const startMs = Date.parse(startedAtIso);
  const deltaMs = Number.isFinite(startMs) ? Math.max(0, nowMs - startMs) : 0;
  const totalSeconds = Math.floor(deltaMs / 1000);
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

/** Format an ISO timestamp as a local `HH:MM` 24-hour string for time inputs and captions. */
export function formatLocalTime(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (!Number.isFinite(date.getTime())) return '';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/** Build UTC ISO timestamps from a local `YYYY-MM-DD` date and `HH:MM` start/end times. */
export function buildShiftTimestamps(
  shiftDate: string,
  startTime: string,
  endTime: string,
): BuiltShiftTimestamps | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(shiftDate.trim());
  const startMatch = /^(\d{2}):(\d{2})$/.exec(startTime.trim());
  const endMatch = /^(\d{2}):(\d{2})$/.exec(endTime.trim());
  if (!dateMatch || !startMatch || !endMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const startH = Number(startMatch[1]);
  const startM = Number(startMatch[2]);
  const endH = Number(endMatch[1]);
  const endM = Number(endMatch[2]);

  if (startH > 23 || startM > 59 || endH > 23 || endM > 59) return null;

  const startDate = new Date(year, month - 1, day, startH, startM, 0, 0);
  if (
    startDate.getFullYear() !== year ||
    startDate.getMonth() !== month - 1 ||
    startDate.getDate() !== day
  ) {
    return null;
  }
  const endDate = new Date(year, month - 1, day, endH, endM, 0, 0);
  if (!Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime())) {
    return null;
  }

  let overnight = false;
  if (endDate.getTime() <= startDate.getTime()) {
    endDate.setDate(endDate.getDate() + 1);
    overnight = true;
  }

  const durationMinutes = Math.round(
    (endDate.getTime() - startDate.getTime()) / 60_000,
  );
  if (durationMinutes <= 0 || durationMinutes > 24 * 60) {
    return null;
  }

  return {
    startedAt: startDate.toISOString(),
    endedAt: endDate.toISOString(),
    durationMinutes,
    overnight,
  };
}

/** Format an ISO `YYYY-MM-DD` date as a full readable date (e.g. `"Dec 28, 2026"`). */
export function formatDateDisplay(isoDate: string): string {
  const parts = isoDate.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return isoDate;
  }
  return DATE_DISPLAY_FORMATTER.format(new Date(Date.UTC(year, month - 1, day)));
}

/** Format a `YYYY-MM` month key as a compact chart label (e.g. `"Dec 26"`). */
export function formatMonthLabel(yearMonth: string): string {
  const parts = yearMonth.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return yearMonth;
  }
  return MONTH_SHORT_FORMATTER.format(new Date(Date.UTC(year, month - 1, 1)));
}

/** Format a `YYYY-MM-DD` local calendar date string for a Date object. */
export function toLocalIsoDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Return today's local calendar date as `YYYY-MM-DD`. */
export function todayIsoDate(): string {
  return toLocalIsoDate(new Date());
}

/** Return the local `YYYY-MM-DD` calendar date `days` days ago. */
export function daysAgoIsoDate(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - Math.max(0, Math.floor(days)));
  return toLocalIsoDate(date);
}

/** Return the first day of the current local month as `YYYY-MM-DD`. */
export function startOfMonthIsoDate(now: Date = new Date()): string {
  return toLocalIsoDate(new Date(now.getFullYear(), now.getMonth(), 1));
}

/** Return the first day of the current local year as `YYYY-MM-DD`. */
export function startOfYearIsoDate(now: Date = new Date()): string {
  return toLocalIsoDate(new Date(now.getFullYear(), 0, 1));
}

/** Parse a user-entered dollar string into integer cents, or `null` if invalid/empty. */
export function parseDollarsToCents(raw: string): number | null {
  const cleaned = raw.trim().replace(/[$,\s]/g, '');
  if (!cleaned) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed * 100);
}

/** Parse a decimal input string (e.g. gallons or odometer), or `null` if empty/invalid. */
export function parseDecimalInput(raw: string): number | null {
  const cleaned = raw.trim().replace(/,/g, '');
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

/** Format a human-readable byte size (e.g. `1536` -> `"1.5 KB"`). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Return IRS standard mileage deduction in integer cents. */
export function computeIrsDeductionCents(
  miles: number,
  rateCentsPerMile: number,
): number {
  if (!Number.isFinite(miles) || !Number.isFinite(rateCentsPerMile)) return 0;
  return Math.round(Math.max(0, miles) * Math.max(0, rateCentsPerMile));
}
