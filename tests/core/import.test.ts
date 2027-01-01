import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/core/index.js';
import {
  detectColumnMapping,
  detectDelimiter,
  normalizeDate,
  parseCsv,
  parseMoneyToCents,
  validateCsvStructure,
} from '../../src/core/import/csv.js';
import { commitImport, mapRows, previewImport } from '../../src/core/import/importEngine.js';
import { buildExpensesCsv, buildShiftsCsv } from '../../src/web/desktop/csvExport.js';
import type { Expense, Shift } from '../../src/web/api/types.js';

const SHIFT_CSV = [
  'Trip date,App,Start,End,Pay,Tips,Stops,Notes',
  '2026-12-10,Uber,1000,1080,"$110.00",20,5,evening',
  '12/11/2026,Uber,1080,1150,95.50,,3,',
  '2026-12-12,Uber,1150,1150,80.00,,2,bad odometer',
  'not-a-date,Uber,1150,1200,70.00,,1,bad date',
  '2026-12-10,Uber,1000,1080,"$110.00",20,5,duplicate of row 1',
].join('\n');

const EXPENSE_CSV = [
  'Transaction Date,Category,Amount,Merchant,Odometer,Gallons,Full tank',
  '2026-12-10,Fuel,45.10,Shell,1080,12.4,yes',
  '2026-12-11,parking & tolls,8.25,Express Toll,1120,,',
  '2026-12-12,Supplies,(12.34),AutoZone,,',
  '2026-12-13,Supplies,9.99,AutoZone,,,',
].join('\n');

describe('CSV parsing', () => {
  it('parses quoted commas, escaped quotes, CRLF, and embedded newlines', () => {
    const parsed = parseCsv('Name,Note\r\n"Doe, Jane","said ""hi""\r\nthen left"\r\nPlain,ok\r\n');
    expect(parsed.headers).toEqual(['Name', 'Note']);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]?.values).toEqual(['Doe, Jane', 'said "hi"\r\nthen left']);
    expect(parsed.rows[1]?.values).toEqual(['Plain', 'ok']);
  });

  it('strips a UTF-8 BOM so the first header detects as Date', () => {
    const parsed = parseCsv('\uFEFFDate,Platform,Pay\n2026-12-10,Uber,110.00\n');
    expect(parsed.headers).toEqual(['Date', 'Platform', 'Pay']);
    expect(detectColumnMapping(parsed.headers, 'shift')).toEqual({
      date: 'Date', platform: 'Platform', gross: 'Pay',
    });
  });

  it('detects semicolon and tab delimiters from the header row', () => {
    expect(detectDelimiter('Date;Platform;Pay')).toBe(';');
    expect(detectDelimiter('Date\tPlatform\tPay')).toBe('\t');
    expect(detectDelimiter('Date,Platform,Pay')).toBe(',');
    expect(detectDelimiter('Date')).toBe(',');

    const semicolon = parseCsv('Date;Platform;Pay\n2026-12-10;Uber;"110,00"\n');
    expect(semicolon.headers).toEqual(['Date', 'Platform', 'Pay']);
    expect(semicolon.rows[0]?.values).toEqual(['2026-12-10', 'Uber', '110,00']);

    const tabbed = parseCsv('Date\tPlatform\tPay\n2026-12-10\tUber\t110.00\n');
    expect(tabbed.headers).toEqual(['Date', 'Platform', 'Pay']);
    expect(tabbed.rows[0]?.values).toEqual(['2026-12-10', 'Uber', '110.00']);
  });

  it('rejects files without headers or data rows', () => {
    expect(validateCsvStructure('')).toEqual({ ok: false, error: 'No headers found in CSV file' });
    expect(validateCsvStructure('Date,Amount\n')).toEqual({ ok: false, error: 'No data rows found in CSV file' });
    expect(validateCsvStructure('Date,Amount\n2026-01-01,1\n').ok).toBe(true);
  });
});

describe('value helpers', () => {
  it('parses money with symbols, commas, and accounting parentheses', () => {
    expect(parseMoneyToCents('$1,234.56')).toBe(123456);
    expect(parseMoneyToCents('-12.5')).toBe(-1250);
    expect(parseMoneyToCents('(12.34)')).toBe(-1234);
    expect(parseMoneyToCents('')).toBeNull();
    expect(parseMoneyToCents('abc')).toBeNull();
  });

  it('normalizes ISO, US slash, and day-first dates; rejects impossible dates', () => {
    expect(normalizeDate('2026-12-10T08:00:00Z')).toBe('2026-12-10');
    expect(normalizeDate('12/11/2026')).toBe('2026-12-11');
    expect(normalizeDate('25/12/2026')).toBe('2026-12-25');
    expect(normalizeDate('2/30/2026')).toBeNull();
    expect(normalizeDate('2026-02-31')).toBeNull();
    expect(normalizeDate('nope')).toBeNull();
  });
});

describe('column auto-detection', () => {
  it('detects shift headers and ignores expense-only fields', () => {
    expect(detectColumnMapping(['Trip date', 'App', 'Start', 'End', 'Pay', 'Notes', 'Merchant'], 'shift')).toEqual({
      date: 'Trip date', platform: 'App', startOdometer: 'Start', endOdometer: 'End', gross: 'Pay', notes: 'Notes',
    });
  });

  it('detects expense headers including bare Amount', () => {
    expect(detectColumnMapping(['Transaction Date', 'Category', 'Amount', 'Merchant'], 'expense')).toEqual({
      date: 'Transaction Date', category: 'Category', amount: 'Amount', store: 'Merchant',
    });
  });

  it('detects money-header currency suffixes while keeping headers verbatim', () => {
    expect(detectColumnMapping(['Date', 'Platform', 'Gross ($)', 'Tips ($)'], 'shift')).toEqual({
      date: 'Date', platform: 'Platform', gross: 'Gross ($)', tips: 'Tips ($)',
    });
    expect(detectColumnMapping(['Date', 'Category', 'Amount ($)'], 'expense')).toEqual({
      date: 'Date', category: 'Category', amount: 'Amount ($)',
    });
    // `Total ($)` must not steal the gross mapping when `Gross ($)` is present.
    expect(detectColumnMapping(['Date', 'Platform', 'Gross ($)', 'Total ($)', 'Tips ($)'], 'shift')).toEqual({
      date: 'Date', platform: 'Platform', gross: 'Gross ($)', tips: 'Tips ($)',
    });
  });
});

describe('GigDocket export round-trip', () => {
  const shiftFixture: Shift = {
    id: 'shift-1', userId: 'u1', shiftDate: '2026-12-10', platform: 'Uber',
    startOdometer: 1000, endOdometer: 1080, grossCents: 11000, tipsCents: 2000,
    stopsCount: 5, notes: 'evening', startedAt: null, endedAt: null,
    durationMinutes: 240, createdAt: '2026-12-10T00:00:00.000Z', updatedAt: '2026-12-10T00:00:00.000Z',
  };
  const expenseFixture: Expense = {
    id: 'expense-1', userId: 'u1', expenseDate: '2026-12-10', category: 'fuel',
    amountCents: 4510, store: 'Shell', location: 'Chicago, IL', odometer: 1080,
    fuelGallons: 12.4, isFullTank: true, notes: '', receipt: null,
    createdAt: '2026-12-10T00:00:00.000Z', updatedAt: '2026-12-10T00:00:00.000Z',
  };

  it('auto-detects every required field of its own shifts export and maps rows cleanly', () => {
    const parsed = parseCsv(buildShiftsCsv([shiftFixture]));
    const mapping = detectColumnMapping(parsed.headers, 'shift');
    expect(mapping).toMatchObject({
      date: 'Date', platform: 'Platform', startOdometer: 'Start Odometer',
      endOdometer: 'End Odometer', gross: 'Gross ($)', tips: 'Tips ($)', notes: 'Notes',
    });
    const [mapped] = mapRows(parsed.rows, parsed.headers, mapping, 'shift');
    expect(mapped?.errors).toEqual([]);
    expect(mapped?.input).toMatchObject({
      shiftDate: '2026-12-10', platform: 'Uber', startOdometer: 1000,
      endOdometer: 1080, grossCents: 11000, tipsCents: 2000, stopsCount: 5,
    });
  });

  it('auto-detects every required field of its own expenses export and maps rows cleanly', () => {
    const parsed = parseCsv(buildExpensesCsv([expenseFixture]));
    const mapping = detectColumnMapping(parsed.headers, 'expense');
    expect(mapping).toMatchObject({
      date: 'Date', category: 'Category', amount: 'Amount ($)',
      store: 'Store', location: 'Location', odometer: 'Odometer', fuelGallons: 'Gallons', isFullTank: 'Full Tank',
    });
    const [mapped] = mapRows(parsed.rows, parsed.headers, mapping, 'expense');
    expect(mapped?.errors).toEqual([]);
    expect(mapped?.input).toMatchObject({
      expenseDate: '2026-12-10', category: 'fuel', amountCents: 4510, store: 'Shell',
      odometer: 1080, fuelGallons: 12.4, isFullTank: true,
    });
  });
});

describe('preview and commit', () => {
  function freshDb() {
    const { db } = openDatabase(':memory:');
    db.prepare(`INSERT INTO users (id, username, password_hash, role, created_at) VALUES ('u1', 'driver', 'hash', 'admin', '2026-12-01T00:00:00.000Z')`).run();
    return db;
  }

  it('maps shifts, flags bad rows, and detects in-file duplicates', () => {
    const db = freshDb();
    try {
      const parsed = parseCsv(SHIFT_CSV);
      const mapping = {
        date: 'Trip date', platform: 'App', startOdometer: 'Start',
        endOdometer: 'End', gross: 'Pay', tips: 'Tips', stops: 'Stops', notes: 'Notes',
      };
      const mapped = mapRows(parsed.rows, parsed.headers, mapping, 'shift');
      expect(mapped[0]?.input).toMatchObject({ shiftDate: '2026-12-10', platform: 'Uber', grossCents: 11000, tipsCents: 2000, stopsCount: 5 });
      expect(mapped[1]?.input).toMatchObject({ shiftDate: '2026-12-11', grossCents: 9550 });
      expect(mapped[2]?.errors).toContain('End odometer must be greater than start odometer');
      expect(mapped[3]?.errors).toContain('Missing or invalid date');

      const preview = previewImport(db, 'u1', parsed, mapping, 'shift');
      expect(preview).toMatchObject({ totalRows: 5, validCount: 2, duplicateCount: 1, errorCount: 2 });
      expect(preview.rows[4]?.duplicateReason).toBe('Duplicate row in file');
    } finally {
      db.close();
    }
  });

  it('normalizes expense categories and flags negative amounts', () => {
    const db = freshDb();
    try {
      const parsed = parseCsv(EXPENSE_CSV);
      const mapping = {
        date: 'Transaction Date', category: 'Category', amount: 'Amount',
        store: 'Merchant', odometer: 'Odometer', fuelGallons: 'Gallons', isFullTank: 'Full tank',
      };
      const mapped = mapRows(parsed.rows, parsed.headers, mapping, 'expense');
      expect(mapped[0]?.input).toMatchObject({ category: 'fuel', amountCents: 4510, fuelGallons: 12.4, isFullTank: true });
      expect(mapped[1]?.input).toMatchObject({ category: 'parking_tolls' });
      expect(mapped[2]?.errors).toContain('Amount must be greater than zero');
      expect(mapped[3]?.errors).toHaveLength(0);
    } finally {
      db.close();
    }
  });

  it('commits valid rows only and skips rows already in the database', () => {
    const db = freshDb();
    try {
      const parsed = parseCsv(SHIFT_CSV);
      const mapping = {
        date: 'Trip date', platform: 'App', startOdometer: 'Start',
        endOdometer: 'End', gross: 'Pay', tips: 'Tips', stops: 'Stops', notes: 'Notes',
      };
      const first = commitImport(db, 'u1', parsed, mapping, 'shift');
      expect(first).toMatchObject({ importedCount: 2, duplicateCount: 1, errorCount: 2, errors: [] });
      expect(db.prepare('SELECT COUNT(*) AS n FROM shifts WHERE user_id = ?').get('u1')).toEqual({ n: 2 });

      const second = commitImport(db, 'u1', parsed, mapping, 'shift');
      expect(second).toMatchObject({ importedCount: 0, duplicateCount: 3, errorCount: 2 });
      expect(db.prepare('SELECT COUNT(*) AS n FROM shifts WHERE user_id = ?').get('u1')).toEqual({ n: 2 });
    } finally {
      db.close();
    }
  });

  it('rolls the whole batch back when a row insert fails mid-commit', () => {
    const db = freshDb();
    try {
      // Sabotage: reject the second shift insert so the first insert must roll back.
      db.exec(`
        CREATE TRIGGER reject_second_shift BEFORE INSERT ON shifts
        WHEN (SELECT COUNT(*) FROM shifts) >= 1
        BEGIN SELECT RAISE(ABORT, 'sabotaged insert'); END;
      `);
      const parsed = parseCsv(SHIFT_CSV);
      const mapping = {
        date: 'Trip date', platform: 'App', startOdometer: 'Start',
        endOdometer: 'End', gross: 'Pay', tips: 'Tips', stops: 'Stops', notes: 'Notes',
      };
      const result = commitImport(db, 'u1', parsed, mapping, 'shift');
      expect(result.importedCount).toBe(0);
      expect(result.errors).toHaveLength(1);
      expect(db.prepare('SELECT COUNT(*) AS n FROM shifts').get() as { n: number }).toEqual({ n: 0 });
    } finally {
      db.close();
    }
  });

  it('commits expenses and rejects fuel rows missing gallons or odometer', () => {
    const db = freshDb();
    try {
      const parsed = parseCsv('Date,Category,Amount,Store\n2026-12-10,Fuel,40.00,Shell\n2026-12-11,Supplies,12.00,AutoZone\n');
      const mapping = { date: 'Date', category: 'Category', amount: 'Amount', store: 'Store' };
      const result = commitImport(db, 'u1', parsed, mapping, 'expense');
      expect(result).toMatchObject({ importedCount: 1, errorCount: 1 });
      expect(db.prepare('SELECT COUNT(*) AS n FROM expenses WHERE user_id = ?').get('u1')).toEqual({ n: 1 });
    } finally {
      db.close();
    }
  });
});
