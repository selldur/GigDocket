/**
 * RFC 4180-compliant CSV parser with column detection.
 * Handles quoted fields, embedded newlines, and variable delimiters.
 */

export interface ParseResult {
  header?: string[];
  rows: string[][];
}

/**
 * Parse CSV text into header (if present) and rows of fields.
 */
export function parseCSV(text: string, options: { delimiter?: string; hasHeader?: boolean } = {}): ParseResult {
  const delimiter = options.delimiter ?? ',';
  const lines = text.split(/\r?\n/);
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];

    // Skip trailing empty lines
    if (i === lines.length - 1 && line.trim() === '') {
      break;
    }

    let j = 0;
    while (j < line.length) {
      const ch = line[j];

      if (inQuotes) {
        if (ch === '"') {
          // Check for escaped quote (doubled)
          if (j + 1 < line.length && line[j + 1] === '"') {
            currentField += '"';
            j += 2;
          } else {
            // End of quoted field
            inQuotes = false;
            j++;
          }
        } else {
          currentField += ch;
          j++;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
          j++;
        } else if (ch === delimiter) {
          currentRow.push(currentField.trim());
          currentField = '';
          j++;
        } else {
          currentField += ch;
          j++;
        }
      }
    }

    // Handle quoted field that spans multiple lines
    if (inQuotes) {
      currentField += '\n';
      continue;
    }

    currentRow.push(currentField.trim());
    currentField = '';
    rows.push(currentRow);
    currentRow = [];
  }

  // Handle last field if no trailing newline
  if (currentField.length > 0) {
    currentRow.push(currentField.trim());
    rows.push(currentRow);
  }

  let header: string[] | undefined;
  if (options.hasHeader !== false && rows.length > 0) {
    header = rows[0];
    return { header, rows: rows.slice(1) };
  }

  return { header, rows };
}

/**
 * Try to auto-detect CSV delimiter by scoring separator frequencies.
 * Tries: comma, tab, semicolon, pipe.
 */
export function detectDelimiter(text: string): string {
  const candidates = [',', '\t', ';', '|'];
  const lines = text.split(/\r?\n/).slice(0, 20); // Sample first 20 lines

  let best = ',';
  let bestScore = 0;

  for (const candidate of candidates) {
    let score = 0;
    for (const line of lines) {
      const count = line.split(candidate).length - 1;
      if (count > 0) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  return best;
}

/**
 * Detect if the first row looks like a header (non-numeric, descriptive).
 */
export function detectHasHeader(text: string): boolean {
  const delimiter = detectDelimiter(text);
  const firstLine = text.split(/\r?\n/)[0];
  if (!firstLine) return false;

  const fields = firstLine.split(delimiter);

  // If any field looks like text (not a number or date), likely a header
  for (const field of fields) {
    const trimmed = field.trim().toLowerCase();
    if (trimmed.length === 0) continue;

    // Check if it looks like a number
    const numMatch = trimmed.match(/^-?\d+(\.\d+)?$/);
    if (numMatch) continue;

    // Check if it looks like a date
    const dateMatch = trimmed.match(/\d{1,2}[/\\-]\d{1,2}[/\\-]\d{2,4}/);
    if (dateMatch) continue;

    // Non-numeric, non-date = likely header
    return true;
  }

  return false;
}
