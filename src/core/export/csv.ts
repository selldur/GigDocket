import { SCHEDULE_C_CATEGORY_ORDER } from '../categories.js';
import type {
  Expense,
  ExpenseCategory,
  PeriodSummary,
  ReceiptFileExt,
  ReceiptMimeType,
  Shift,
} from '../types.js';

const UTF8_BOM = '\uFEFF';
const CRLF = '\r\n';
const NUMERIC_LITERAL_RE = /^-?\d+(?:\.\d+)?$/;
const FORMULA_PREFIX_RE = /^[\t\r ]*[=+\-@\t\r]/;
const RFC4180_SPECIAL_RE = /[",\r\n]/;

/** Human-readable category labels shared by CSV tax exports. */
export const CSV_EXPENSE_CATEGORY_LABELS: Readonly<
  Record<ExpenseCategory, string>
> = {
  fuel: 'Fuel',
  maintenance: 'Maintenance',
  parking_tolls: 'Parking & Tolls',
  supplies: 'Supplies',
  phone: 'Phone & Data',
  insurance: 'Insurance',
  non_car: 'Non-Car Expense',
  other: 'Other',
};

/**
 * Escapes a CSV text cell per RFC-4180 with formula-injection protection (CWE-1236).
 * Numeric literals (e.g. `-45.00`) pass through unaltered for spreadsheet math.
 */
export function escapeCsvText(value: string | null | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }

  let cell = value;
  if (!NUMERIC_LITERAL_RE.test(cell) && FORMULA_PREFIX_RE.test(cell)) {
    cell = `'${cell}`;
  }

  if (RFC4180_SPECIAL_RE.test(cell)) {
    return `"${cell.replaceAll('"', '""')}"`;
  }
  return cell;
}

/** Formats an optional finite number for CSV output without locale separators. */
export function escapeCsvNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '';
  }
  return String(value);
}

/** Formats integer cents as plain decimal USD (e.g. 1250 -> "12.50"). */
export function formatCentsDecimal(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** Builds a chronological RFC-4180 CSV (UTF-8 BOM + CRLF) of shifts. */
export function buildShiftsCsv(shifts: readonly Shift[]): string {
  const sorted = [...shifts].sort(
    (a, b) =>
      a.shiftDate.localeCompare(b.shiftDate) ||
      a.createdAt.localeCompare(b.createdAt),
  );

  const lines: string[] = [
    [
      'Date',
      'Platform',
      'Start Time (UTC)',
      'End Time (UTC)',
      'Duration (min)',
      'Start Odometer',
      'End Odometer',
      'Miles',
      'Gross (USD)',
      'Tips (USD)',
      'Total Pay (USD)',
      'Notes',
      'Stops',
      'Platform Splits',
    ]
      .map(escapeCsvText)
      .join(','),
  ];

  for (const shift of sorted) {
    const miles = Number((shift.endOdometer - shift.startOdometer).toFixed(2));
    const splitsText =
      shift.splits && shift.splits.length > 0
        ? shift.splits
            .map(
              (leg) =>
                `${leg.platform}: $${formatCentsDecimal(leg.grossCents)}` +
                (leg.tipsCents > 0
                  ? ` (+$${formatCentsDecimal(leg.tipsCents)} tips)`
                  : ''),
            )
            .join('; ')
        : '';
    lines.push(
      [
        escapeCsvText(shift.shiftDate),
        escapeCsvText(shift.platform),
        escapeCsvText(shift.startedAt),
        escapeCsvText(shift.endedAt),
        escapeCsvNumber(shift.durationMinutes),
        escapeCsvNumber(shift.startOdometer),
        escapeCsvNumber(shift.endOdometer),
        escapeCsvNumber(miles),
        escapeCsvText(formatCentsDecimal(shift.grossCents)),
        escapeCsvText(formatCentsDecimal(shift.tipsCents)),
        escapeCsvText(formatCentsDecimal(shift.grossCents + shift.tipsCents)),
        escapeCsvText(shift.notes),
        escapeCsvNumber(shift.stopsCount),
        escapeCsvText(splitsText),
      ].join(','),
    );
  }

  return `${UTF8_BOM}${lines.join(CRLF)}${CRLF}`;
}

/** Builds a chronological RFC-4180 CSV (UTF-8 BOM + CRLF) of expenses. */
export function buildExpensesCsv(
  expenses: readonly Expense[],
  receiptPathsByExpenseId?: ReadonlyMap<string, string>,
): string {
  const sorted = [...expenses].sort(
    (a, b) =>
      a.expenseDate.localeCompare(b.expenseDate) ||
      a.createdAt.localeCompare(b.createdAt),
  );

  const lines: string[] = [
    [
      'Date',
      'Category',
      'Store',
      'Location',
      'Odometer',
      'Fuel (gal)',
      'Price/Gal (USD)',
      'Full Tank',
      'Amount (USD)',
      'Notes',
      'Has Receipt',
      'Receipt File',
    ]
      .map(escapeCsvText)
      .join(','),
  ];

  for (const expense of sorted) {
    const categoryLabel = CSV_EXPENSE_CATEGORY_LABELS[expense.category];
    const hasReceipt = expense.receipt !== null ? 'Yes' : 'No';
    const receiptPath = receiptPathsByExpenseId?.get(expense.id) ?? '';
    const pricePerGal =
      expense.category === 'fuel' &&
      expense.fuelGallons !== null &&
      expense.fuelGallons > 0
        ? (expense.amountCents / 100 / expense.fuelGallons).toFixed(2)
        : '';
    const fullTankLabel =
      expense.category === 'fuel'
        ? expense.isFullTank === false
          ? 'No'
          : 'Yes'
        : '';
    lines.push(
      [
        escapeCsvText(expense.expenseDate),
        escapeCsvText(categoryLabel),
        escapeCsvText(expense.store),
        escapeCsvText(expense.location),
        escapeCsvNumber(expense.odometer),
        escapeCsvNumber(expense.fuelGallons),
        escapeCsvText(pricePerGal),
        escapeCsvText(fullTankLabel),
        escapeCsvText(formatCentsDecimal(expense.amountCents)),
        escapeCsvText(expense.notes),
        escapeCsvText(hasReceipt),
        escapeCsvText(receiptPath),
      ].join(','),
    );
  }

  return `${UTF8_BOM}${lines.join(CRLF)}${CRLF}`;
}

/** Builds a 2-column `Metric,Value` CSV summary for a tax-year packet. */
export function buildTaxSummaryCsv(
  scopeLabel: string,
  summary: PeriodSummary,
  receiptCount: number,
  irsRateCents?: number,
): string {
  const rows: [string, string][] = [
    ['Tax Scope', scopeLabel],
    ['Shifts', String(summary.shiftCount)],
    ['Expenses', String(summary.expenseCount)],
    ['Attached Receipts', String(receiptCount)],
    ['Total Miles', String(Number(summary.totalMiles.toFixed(2)))],
    ['Total Duration (min)', String(summary.totalDurationMinutes)],
    ['Gross Pay (USD)', formatCentsDecimal(summary.grossCents)],
    ['Tips (USD)', formatCentsDecimal(summary.tipsCents)],
    ['Total Income (USD)', formatCentsDecimal(summary.totalIncomeCents)],
    ['Total Expenses (USD)', formatCentsDecimal(summary.expensesCents)],
    ['Net Earnings (USD)', formatCentsDecimal(summary.netCents)],
    [
      'Avg Dollars per Mile (USD)',
      summary.dollarsPerMile === null ? '' : summary.dollarsPerMile.toFixed(2),
    ],
    [
      'Avg Dollars per Hour (USD)',
      summary.dollarsPerHour === null ? '' : summary.dollarsPerHour.toFixed(2),
    ],
    ['Fuel Fill-Ups', String(summary.fuel.fillUpCount)],
    [
      'Fuel Gallons',
      summary.fuel.totalGallons > 0 ? String(summary.fuel.totalGallons) : '',
    ],
    ['Fuel Spend (USD)', formatCentsDecimal(summary.fuel.totalFuelCents)],
    [
      'Avg Fuel MPG',
      summary.fuel.avgMpg === null ? '' : summary.fuel.avgMpg.toFixed(1),
    ],
    [
      'Avg Fuel Cost per Mile (USD)',
      summary.fuel.fuelCostPerMile === null
        ? ''
        : summary.fuel.fuelCostPerMile.toFixed(3),
    ],
    [
      'Avg Fuel Price per Gallon (USD)',
      summary.fuel.avgPricePerGallon === null
        ? ''
        : summary.fuel.avgPricePerGallon.toFixed(2),
    ],
  ];

  if (summary.expenseBreakdown) {
    for (const category of SCHEDULE_C_CATEGORY_ORDER) {
      rows.push([
        `Expense Category: ${CSV_EXPENSE_CATEGORY_LABELS[category]} (USD)`,
        formatCentsDecimal(summary.expenseBreakdown.byCategoryCents[category]),
      ]);
    }
    rows.push([
      'Vehicle Expenses Subtotal (USD)',
      formatCentsDecimal(summary.expenseBreakdown.vehicleExpensesCents),
    ]);
    rows.push([
      'Non-Vehicle Expenses Subtotal (USD)',
      formatCentsDecimal(summary.expenseBreakdown.nonVehicleExpensesCents),
    ]);
  }

  if (
    irsRateCents !== undefined &&
    Number.isFinite(irsRateCents) &&
    irsRateCents > 0
  ) {
    const deductionCents = Math.round(summary.totalMiles * irsRateCents);
    rows.push(['IRS Mileage Rate (USD/mi)', formatCentsDecimal(irsRateCents)]);
    rows.push([
      'Est. IRS Mileage Deduction (USD)',
      formatCentsDecimal(deductionCents),
    ]);
  }

  const lines: string[] = [
    ['Metric', 'Value'].map(escapeCsvText).join(','),
    ...rows.map(([metric, value]) =>
      `${escapeCsvText(metric)},${escapeCsvText(value)}`,
    ),
  ];

  return `${UTF8_BOM}${lines.join(CRLF)}${CRLF}`;
}

/** Maps a validated receipt MIME type to its canonical file extension. */
export function mimeTypeToExt(mimeType: ReceiptMimeType): ReceiptFileExt {
  switch (mimeType) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
  }
}

/**
 * Generates a deterministic, collision-safe, path-safe relative archive path
 * (`receipts/<date>_<category>_<shortId>.<ext>`) and records it in `usedPaths`.
 */
export function buildReceiptArchivePath(
  expense: Expense,
  ext: ReceiptFileExt,
  usedPaths: Set<string>,
): string {
  const safeDate = sanitizePathSegment(expense.expenseDate, 'date');
  const safeCat = sanitizePathSegment(expense.category, 'expense');
  const rawShortId = expense.id.slice(0, 8);
  const shortId = sanitizePathSegment(rawShortId, 'id');

  const base = `receipts/${safeDate}_${safeCat}_${shortId}`;
  let candidate = `${base}.${ext}`;
  let suffix = 2;
  while (usedPaths.has(candidate)) {
    candidate = `${base}-${suffix}.${ext}`;
    suffix += 1;
  }

  usedPaths.add(candidate);
  return candidate;
}

function sanitizePathSegment(value: string, fallback: string): string {
  const cleaned = value.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return cleaned.length > 0 ? cleaned : fallback;
}
