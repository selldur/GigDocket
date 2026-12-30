import type { Expense, Shift } from '../api/types.js';
import { EXPENSE_CATEGORY_LABELS } from '../utils/format.js';

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

/**
 * Escapes one CSV cell per RFC-4180 and neutralizes spreadsheet formula injection
 * (`=`, `+`, `-`, `@`, tab, CR) by prefixing a leading single quote.
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const raw = String(value);
  const safe = FORMULA_PREFIX.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/** Builds a formula-safe CSV string for selected shifts. */
export function buildShiftsCsv(shifts: readonly Shift[]): string {
  const header = [
    'Date',
    'Platform',
    'Start Odometer',
    'End Odometer',
    'Miles',
    'Duration (min)',
    'Stops',
    'Gross ($)',
    'Tips ($)',
    'Total ($)',
    'Notes',
  ];
  const rows = shifts.map((s) => {
    const miles = s.endOdometer - s.startOdometer;
    const total = s.grossCents + s.tipsCents;
    return [
      s.shiftDate,
      s.platform,
      s.startOdometer,
      s.endOdometer,
      miles,
      s.durationMinutes ?? '',
      s.stopsCount ?? '',
      (s.grossCents / 100).toFixed(2),
      (s.tipsCents / 100).toFixed(2),
      (total / 100).toFixed(2),
      s.notes,
    ]
      .map(escapeCsvCell)
      .join(',');
  });
  return [header.join(','), ...rows].join('\n');
}

/** Builds a formula-safe CSV string for selected expenses. */
export function buildExpensesCsv(expenses: readonly Expense[]): string {
  const header = [
    'Date',
    'Category',
    'Amount ($)',
    'Odometer',
    'Gallons',
    'Full Tank',
    'Store',
    'Location',
    'Notes',
  ];
  const rows = expenses.map((e) =>
    [
      e.expenseDate,
      EXPENSE_CATEGORY_LABELS[e.category],
      (e.amountCents / 100).toFixed(2),
      e.odometer ?? '',
      e.fuelGallons ?? '',
      e.isFullTank ? 'Yes' : 'No',
      e.store,
      e.location,
      e.notes,
    ]
      .map(escapeCsvCell)
      .join(','),
  );
  return [header.join(','), ...rows].join('\n');
}

/** Triggers a local browser download for generated CSV text. */
export function triggerCsvDownload(filename: string, csvText: string): void {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
