/**
 * CSV parsing and column auto-detection for GigDocket imports.
 *
 * Single parser for the whole import feature: RFC 4180 quoting, embedded
 * newlines, CRLF, and optional header detection. Column mapping uses one
 * direction everywhere — `Record<targetField, csvHeader>` — so the engine,
 * presets, API, and wizard all agree on what a mapping is.
 */

export interface ParsedCsvRow {
  readonly values: readonly string[];
}

export interface ParsedCsv {
  readonly headers: readonly string[];
  readonly rows: readonly ParsedCsvRow[];
}

export type ImportEntityType = 'shift' | 'expense';

/** GigDocket target fields a CSV column can map to, per entity type. */
export const SHIFT_FIELDS = [
  'date',
  'platform',
  'startOdometer',
  'endOdometer',
  'gross',
  'tips',
  'stops',
  'notes',
] as const;
export type ShiftField = (typeof SHIFT_FIELDS)[number];

export const EXPENSE_FIELDS = [
  'date',
  'category',
  'amount',
  'store',
  'location',
  'odometer',
  'fuelGallons',
  'isFullTank',
  'notes',
] as const;
export type ExpenseField = (typeof EXPENSE_FIELDS)[number];

export type ImportField = ShiftField | ExpenseField;

/** Target-field → CSV header name. Missing entries mean "unmapped". */
export type ColumnMapping = Readonly<Record<string, string>>;

const HEADER_CANDIDATES: ReadonlyArray<{
  readonly label: ImportField;
  readonly patterns: readonly RegExp[];
}> = [
  { label: 'date', patterns: [/^date$/i, /^transaction.?date$/i, /^post.?date$/i, /^posted.?date$/i, /^completed.?date$/i, /^entry.?date$/i, /^gig.?date$/i, /^trip.?date$/i, /^shift.?date$/i, /^day$/i] },
  { label: 'platform', patterns: [/^platform$/i, /^app$/i, /^service$/i, /^driver.?app$/i, /^gig.?app$/i] },
  { label: 'store', patterns: [/^store$/i, /^merchant$/i, /^vendor$/i, /^location.?name$/i, /^paid.?to$/i] },
  { label: 'location', patterns: [/^location$/i, /^address$/i, /^city$/i, /^state$/i] },
  { label: 'startOdometer', patterns: [/^start.?odometer$/i, /^odo.?start$/i, /^start.?miles$/i, /^starting.?odometer$/i, /^start$/i] },
  { label: 'endOdometer', patterns: [/^end.?odometer$/i, /^odo.?end$/i, /^end.?miles$/i, /^ending.?odometer$/i, /^end$/i] },
  { label: 'odometer', patterns: [/^odometer$/i, /^miles$/i, /^mileage$/i, /^distance$/i, /^trip.?miles$/i, /^odo$/i] },
  { label: 'gross', patterns: [/^gross$/i, /^pay$/i, /^earnings$/i, /^income$/i, /^fare$/i, /^trip.?pay$/i, /^gross.?pay$/i, /^amount$/i] },
  { label: 'tips', patterns: [/^tips?$/i, /^tip.?total$/i, /^tip.?amount$/i] },
  { label: 'amount', patterns: [/^total$/i, /^net$/i, /^amount$/i, /^amount.?due$/i, /^charge.?amount$/i, /^expense.?amount$/i, /^cost$/i] },
  { label: 'category', patterns: [/^category$/i, /^expense.?type$/i, /^type$/i, /^kind$/i, /^item$/i] },
  { label: 'fuelGallons', patterns: [/^fuel.?gallons?$/i, /^gallons?$/i, /^fuel.?volume$/i] },
  { label: 'isFullTank', patterns: [/^full.?tank$/i, /^is.?full.?tank$/i, /^filled$/i] },
  { label: 'stops', patterns: [/^stops?$/i, /^stops.?count$/i, /^deliveries?$/i] },
  { label: 'notes', patterns: [/^notes?$/i, /^memo$/i, /^description$/i, /^details?$/i, /^comment$/i] },
];

/** Parse CSV text into headers and data rows. The first row is always the header. */
export function parseCsv(text: string): ParsedCsv {
  const lines = splitCsvLines(text);
  if (lines.length === 0) return { headers: [], rows: [] };
  const headers = parseCsvLine(lines[0] ?? '').map((h) => h.trim());
  const rows: ParsedCsvRow[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || line.trim() === '') continue;
    rows.push({ values: parseCsvLine(line) });
  }
  return { headers, rows };
}

/** Split CSV text into physical lines, respecting embedded newlines within quotes. */
export function splitCsvLines(text: string): string[] {
  const lines: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        // Escaped quote: keep both characters verbatim so parseCsvLine
        // can unescape them; collapsing here corrupts the field.
        current += '""';
        i += 1;
      } else {
        inQuotes = !inQuotes;
        current += ch;
      }
    } else if (ch === '\n' && !inQuotes) {
      lines.push(current.endsWith('\r') ? current.slice(0, -1) : current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.length > 0) lines.push(current);
  return lines;
}

/** Parse a single CSV line into values, respecting quoting. */
export function parseCsvLine(line: string): string[] {
  const values: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      values.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  values.push(current);
  return values;
}

/**
 * Auto-detect a target-field → header mapping from CSV headers.
 * Only fields valid for `entityType` are suggested; first matching header wins.
 */
export function detectColumnMapping(
  headers: readonly string[],
  entityType: ImportEntityType,
): ColumnMapping {
  const allowed: ReadonlySet<string> =
    entityType === 'shift' ? new Set<string>(SHIFT_FIELDS) : new Set<string>(EXPENSE_FIELDS);
  const mapping: Record<string, string> = {};
  const used = new Set<string>();
  for (const rawHeader of headers) {
    const header = rawHeader.trim();
    for (const candidate of HEADER_CANDIDATES) {
      if (!allowed.has(candidate.label) || used.has(candidate.label)) continue;
      if (candidate.patterns.some((p) => p.test(header))) {
        mapping[candidate.label] = header;
        used.add(candidate.label);
        break;
      }
    }
  }
  return mapping;
}

/** Parse a money string ("$1,234.56", "-12.5", "42", "(12.34)") into integer cents, or null. */
export function parseMoneyToCents(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  let cleaned = raw.replace(/[$€£,\s]/g, '');
  let negative = false;
  if (cleaned.startsWith('(') && cleaned.endsWith(')')) {
    negative = true;
    cleaned = cleaned.slice(1, -1);
  }
  if (cleaned === '' || cleaned === '-' || cleaned === '+') return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value)) return null;
  const cents = Math.round(value * 100);
  return negative ? -Math.abs(cents) : cents;
}

/** Parse a plain number string ("1,234.5") into a finite number, or null. */
export function parseNumberValue(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const cleaned = raw.replace(/[\s,]/g, '');
  if (cleaned === '' || cleaned === '-' || cleaned === '+') return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

/**
 * Normalize a date string to YYYY-MM-DD, or return null.
 * Accepts ISO dates/timestamps and US-style M/D/YYYY (and D/M/YYYY when the
 * first component exceeds 12, which cannot be a US month).
 */
export function normalizeDate(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const value = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    return isValidCalendarDate(y, m, d) ? `${iso[1]}-${iso[2]}-${iso[3]}` : null;
  }
  const slash = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/.exec(value);
  if (slash) {
    const first = Number(slash[1]);
    const second = Number(slash[2]);
    let year = Number(slash[3]);
    if (year < 100) year += year >= 69 ? 1900 : 2000;
    const [month, day] = first > 12 ? [second, first] : [first, second];
    if (isValidCalendarDate(year, month, day)) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return null;
}

/** Validate a CSV file has a header and at least one data row. */
export function validateCsvStructure(text: string): { ok: boolean; error?: string } {
  try {
    const parsed = parseCsv(text);
    if (parsed.headers.length === 0) return { ok: false, error: 'No headers found in CSV file' };
    if (parsed.rows.length === 0) return { ok: false, error: 'No data rows found in CSV file' };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `Failed to parse CSV: ${err instanceof Error ? err.message : String(err)}` };
  }
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}
