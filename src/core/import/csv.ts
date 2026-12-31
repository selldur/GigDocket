/**
 * RFC 4180-compliant CSV parser with header auto-detection and column mapping.
 */

const HEADER_CANDIDATES = [
  { label: 'date', patterns: [/^date$/i, /^transaction.?date$/i, /^post.?date$/i, /^posted.?date$/i, /^completed.?date$/i, /^entry.?date$/i, /^gig.?date$/i] },
  { label: 'time', patterns: [/^time$/i, /^transaction.?time$/i, /^start.?time$/i] },
  { label: 'platform', patterns: [/^platform$/i, /^app$/i, /^service$/i, /^driver.?app$/i, /^gig.?app$/i] },
  { label: 'store', patterns: [/^store$/i, /^merchant$/i, /^vendor$/i, /^location.?name$/i, /^paid.?to$/i] },
  { label: 'location', patterns: [/^location$/i, /^address$/i, /^city$/i, /^state$/i] },
  { label: 'miles', patterns: [/^miles$/i, /^distance$/i, /^mileage$/i, /^odometer$/i, /^trip.?miles$/i] },
  { label: 'startOdometer', patterns: [/^start.?odometer$/i, /^odo.?start$/i] },
  { label: 'endOdometer', patterns: [/^end.?odometer$/i, /^odo.?end$/i] },
  { label: 'gross', patterns: [/^gross$/i, /^pay$/i, /^earnings$/i, /^income$/i, /^fare$/i, /^trip.?pay$/i, /^amount$/i] },
  { label: 'tips', patterns: [/^tips?$/i, /^tip.?total$/i, /^tip.?amount$/i] },
  { label: 'total', patterns: [/^total$/i, /^net$/i, /^amount.?due$/i, /^charge.?amount$/i] },
  { label: 'category', patterns: [/^category$/i, /^type$/i, /^expense.?type$/i, /^item$/i] },
  { label: 'notes', patterns: [/^notes?$/i, /^memo$/i, /^description$/i, /^details?$/i, /^comment$/i] },
];

export interface ParsedCsvRow {
  readonly values: string[];
}

export interface ParsedCsv {
  readonly headers: string[];
  readonly rows: ParsedCsvRow[];
}

export interface ColumnMapping {
  readonly date?: string;
  readonly time?: string;
  readonly platform?: string;
  readonly store?: string;
  readonly location?: string;
  readonly miles?: string;
  readonly startOdometer?: string;
  readonly endOdometer?: string;
  readonly gross?: string;
  readonly tips?: string;
  readonly total?: string;
  readonly category?: string;
  readonly notes?: string;
}

export interface MappingSuggestion {
  readonly header: string;
  readonly target: string;
  readonly confidence: number;
}

/**
 * Parse CSV text into headers and rows.
 * Handles RFC 4180 edge cases: quoted commas, embedded newlines, escaped quotes.
 */
export function parseCsv(text: string): ParsedCsv {
  const lines = splitCsvLines(text);
  if (lines.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = parseCsvLine(lines[0]).map(h => h.trim());
  const rows: ParsedCsvRow[] = [];

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === '') continue;
    rows.push({ values: parseCsvLine(line) });
  }

  return { headers, rows };
}

/** Split CSV into lines, respecting embedded newlines within quotes. */
function splitCsvLines(text: string): string[] {
  const lines: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && i + 1 < text.length && text[i + 1] === '"') {
        current += ch;
        i += 1;
      } else {
        inQuotes = !inQuotes;
        current += ch;
      }
    } else if (ch === '\n' && !inQuotes) {
      if (current.endsWith('\r')) {
        lines.push(current.slice(0, -1));
      } else {
        lines.push(current);
      }
      current = '';
    } else {
      current += ch;
    }
  }

  if (current.length > 0) {
    lines.push(current);
  }

  return lines;
}

/** Parse a single CSV line into values, respecting quoting. */
function parseCsvLine(line: string): string[] {
  const values: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        values.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
  }

  values.push(current);
  return values;
}

/**
 * Auto-detect column mapping from headers using pattern matching.
 * Returns a ColumnMapping object with detected field assignments.
 */
export function detectColumnMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const used = new Set<string>();

  for (const header of headers) {
    const trimmed = header.trim();
    for (const candidate of HEADER_CANDIDATES) {
      if (used.has(candidate.label)) continue;
      for (const pattern of candidate.patterns) {
        if (pattern.test(trimmed)) {
          (mapping as Record<string, string>)[candidate.label] = trimmed;
          used.add(candidate.label);
          break;
        }
      }
    }
  }

  return mapping;
}

/**
 * Suggest column mappings based on header names.
 * Returns suggestions sorted by confidence.
 */
export function suggestMappings(headers: string[]): MappingSuggestion[] {
  const suggestions: MappingSuggestion[] = [];

  for (const header of headers) {
    const trimmed = header.trim();
    for (const candidate of HEADER_CANDIDATES) {
      for (const pattern of candidate.patterns) {
        if (pattern.test(trimmed)) {
          suggestions.push({
            header: trimmed,
            target: candidate.label,
            confidence: 0.85,
          });
          break;
        }
      }
    }
  }

  return suggestions.sort((a, b) => b.confidence - a.confidence);
}

/**
 * Validate a CSV file has parseable structure.
 */
export function validateCsvStructure(text: string): { ok: boolean; error?: string } {
  try {
    const parsed = parseCsv(text);
    if (parsed.headers.length === 0) {
      return { ok: false, error: 'No headers found in CSV file' };
    }
    if (parsed.rows.length === 0) {
      return { ok: false, error: 'No data rows found in CSV file' };
    }
    return { ok: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: `Failed to parse CSV: ${msg}` };
  }
}