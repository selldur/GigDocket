import type { ParseResult } from './csv-parser.js';

/**
 * Column detection and mapping for import.
 */

export type ColumnType = 'date' | 'time' | 'number' | 'currency' | 'text' | 'odometer' | 'platform' | 'category' | 'store' | 'notes';

interface ColumnProfile {
  name: string;
  type: ColumnType;
  examples: string[];
}

function sampleValues(rows: string[][], colIndex: number): string[] {
  const samples: string[] = [];
  for (let i = 0; i < Math.min(rows.length, 5); i++) {
    const row = rows[i];
    if (colIndex < row.length) {
      samples.push(row[colIndex]);
    }
  }
  return samples;
}

function inferColumnProfile(name: string, samples: string[]): ColumnProfile {
  const lower = name.toLowerCase();
  const nonEmptySamples = samples.filter(s => s.length > 0);

  // Date detection
  if (lower.includes('date') || lower.includes('time') || lower.includes('when')) {
    return { name, type: 'date', examples: nonEmptySamples };
  }

  // Time detection
  if (lower.includes('time') || lower.includes('start') || lower.includes('end')) {
    return { name, type: 'time', examples: nonEmptySamples };
  }

  // Platform detection
  if (lower.includes('platform') || lower.includes('app') || lower.includes('service') || lower.includes('vendor')) {
    return { name, type: 'platform', examples: nonEmptySamples };
  }

  // Odometer detection
  if (lower.includes('odometer') || lower.includes('mileage') || lower.includes('miles') || lower.includes('trip') && lower.includes('dist')) {
    return { name, type: 'odometer', examples: nonEmptySamples };
  }

  // Store/Location detection
  if (lower.includes('store') || lower.includes('merchant') || lower.includes('location') || lower.includes('where')) {
    return { name, type: 'store', examples: nonEmptySamples };
  }

  // Category detection
  if (lower.includes('category') || lower.includes('type') || lower.includes('kind')) {
    return { name, type: 'category', examples: nonEmptySamples };
  }

  // Notes detection
  if (lower.includes('note') || lower.includes('description') || lower.includes('memo') || lower.includes('detail')) {
    return { name, type: 'notes', examples: nonEmptySamples };
  }

  // Currency detection based on sample values
  for (const sample of nonEmptySamples) {
    if (sample.includes('$') || sample.includes('¢')) {
      return { name, type: 'currency', examples: nonEmptySamples };
    }
  }

  // Number detection based on sample values
  const numericRegex = /^\s*-?\d+(\.\d+)?\s*$/;
  const allNumeric = nonEmptySamples.length > 0 && nonEmptySamples.every(s => numericRegex.test(s));
  if (allNumeric) {
    return { name, type: 'number', examples: nonEmptySamples };
  }

  // Default to text
  return { name, type: 'text', examples: nonEmptySamples };
}

/**
 * Profile all columns in the CSV to help with mapping.
 */
export function profileColumns(header: string[], rows: string[][]): ColumnProfile[] {
  const profiles: ColumnProfile[] = [];

  for (let i = 0; i < header.length; i++) {
    const name = header[i].trim();
    const samples = sampleValues(rows, i);
    profiles.push(inferColumnProfile(name, samples));
  }

  return profiles;
}

/**
 * Auto-suggest mapping from CSV columns to GigDocket fields.
 */
export interface AutoMapping {
  shift: {
    date: string | null;
    platform: string | null;
    startOdometer: string | null;
    endOdometer: string | null;
    gross: string | null;
    tips: string | null;
    notes: string | null;
  };
  expense: {
    date: string | null;
    category: string | null;
    amount: string | null;
    store: string | null;
    odometer: string | null;
    fuelGallons: string | null;
    isFullTank: string | null;
    notes: string | null;
  };
}

export function autoMapColumns(profiles: ColumnProfile[]): AutoMapping {
  const mapping: AutoMapping = {
    shift: { date: null, platform: null, startOdometer: null, endOdometer: null, gross: null, tips: null, notes: null },
    expense: { date: null, category: null, amount: null, store: null, odometer: null, fuelGallons: null, isFullTank: null, notes: null }
  };

  for (const profile of profiles) {
    switch (profile.type) {
      case 'date':
        if (!mapping.shift.date) mapping.shift.date = profile.name;
        if (!mapping.expense.date) mapping.expense.date = profile.name;
        break;
      case 'platform':
        if (!mapping.shift.platform) mapping.shift.platform = profile.name;
        break;
      case 'odometer':
        if (!mapping.shift.endOdometer) mapping.shift.endOdometer = profile.name;
        if (!mapping.expense.odometer) mapping.expense.odometer = profile.name;
        break;
      case 'currency':
      case 'number':
        if (!mapping.shift.gross) {
          mapping.shift.gross = profile.name;
        } else if (!mapping.shift.tips) {
          mapping.shift.tips = profile.name;
        } else if (!mapping.expense.amount) {
          mapping.expense.amount = profile.name;
        }
        break;
      case 'store':
        if (!mapping.expense.store) mapping.expense.store = profile.name;
        break;
      case 'category':
        if (!mapping.expense.category) mapping.expense.category = profile.name;
        break;
      case 'notes':
        if (!mapping.shift.notes) mapping.shift.notes = profile.name;
        if (!mapping.expense.notes) mapping.expense.notes = profile.name;
        break;
    }
  }

  return mapping;
}
