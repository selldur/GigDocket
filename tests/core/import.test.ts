import { describe, expect, it } from 'vitest';
import { createVehicle, openDatabase } from '../../src/core/index.js';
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

describe('v2.1.0 interactive preview overrides, defaults, and exclusions', () => {
  function freshDbWithVehicles() {
    const { db } = openDatabase(':memory:');
    db.prepare(`INSERT INTO users (id, username, password_hash, role, created_at) VALUES ('u1', 'driver', 'hash', 'admin', '2026-12-01T00:00:00.000Z')`).run();
    db.prepare(`INSERT INTO users (id, username, password_hash, role, created_at) VALUES ('u2', 'other', 'hash', 'member', '2026-12-01T00:00:00.000Z')`).run();
    const civic = createVehicle(db, 'u1', { name: 'Honda Civic' });
    const prius = createVehicle(db, 'u1', { name: 'Toyota Prius' });
    const otherCar = createVehicle(db, 'u2', { name: 'Other Car' });
    return { db, civic, prius, otherCar };
  }

  it('auto-detects optional vehicle column headers', () => {
    expect(detectColumnMapping(['Date', 'Platform', 'Vehicle Name', 'Pay'], 'shift')).toEqual({
      date: 'Date', platform: 'Platform', vehicle: 'Vehicle Name', gross: 'Pay',
    });
    expect(detectColumnMapping(['Date', 'Category', 'Car', 'Amount'], 'expense')).toEqual({
      date: 'Date', category: 'Category', vehicle: 'Car', amount: 'Amount',
    });
  });

  it('fixes invalid rows and populates unmapped columns via rowOverrides', () => {
    const { db, prius } = freshDbWithVehicles();
    try {
      const parsed = parseCsv(SHIFT_CSV);
      const mapping = {
        date: 'Trip date', platform: 'App', startOdometer: 'Start',
        endOdometer: 'End', gross: 'Pay',
      };
      const rowOverrides = {
        '2': { endOdometer: '1200', tips: '15.00', notes: 'fixed odo', vehicle: 'toyota prius' },
        '3': { date: '2026-12-13' },
      };
      const preview = previewImport(db, 'u1', parsed, mapping, 'shift', { rowOverrides });
      expect(preview).toMatchObject({ totalRows: 5, validCount: 4, duplicateCount: 1, errorCount: 0, excludedCount: 0 });
      expect(preview.rows[2]?.fieldErrors).toEqual({});
      expect(preview.rows[2]?.resolvedVehicleId).toBe(prius.id);

      const commit = commitImport(db, 'u1', parsed, mapping, 'shift', 'fixed.csv', { rowOverrides });
      expect(commit).toMatchObject({ importedCount: 4, duplicateCount: 1, errorCount: 0, excludedCount: 0, errors: [] });
      const fixed = db
        .prepare('SELECT end_odometer, tips_cents, notes, vehicle_id FROM shifts WHERE user_id = ? AND shift_date = ?')
        .get('u1', '2026-12-12') as { end_odometer: number; tips_cents: number; notes: string; vehicle_id: string };
      expect(fixed).toEqual({
        end_odometer: 1200, tips_cents: 1500, notes: 'fixed odo', vehicle_id: prius.id,
      });
    } finally {
      db.close();
    }
  });

  it('applies bulk defaults only to missing cells without overwriting CSV or explicit overrides', () => {
    const { db, civic, prius } = freshDbWithVehicles();
    try {
      const parsed = parseCsv([
        'Date,Platform,Start,End,Pay,Vehicle',
        '2026-12-10,,100,120,40.00,',
        '2026-12-11,DoorDash,120,150,55.00,Toyota Prius',
        '2026-12-12,,150,180,60.00,',
      ].join('\n'));
      const mapping = {
        date: 'Date', platform: 'Platform', startOdometer: 'Start',
        endOdometer: 'End', gross: 'Pay', vehicle: 'Vehicle',
      };
      const options = {
        defaults: { platform: 'Uber', vehicleId: civic.id },
        // Explicit empty override on row 2 opts out of the default vehicle.
        rowOverrides: { '2': { vehicle: '' } },
      };
      const preview = previewImport(db, 'u1', parsed, mapping, 'shift', options);
      expect(preview).toMatchObject({ totalRows: 3, validCount: 3, errorCount: 0 });
      expect(preview.missingCounts).toEqual({ platform: 2, category: 0, vehicle: 1 });
      expect(preview.rows[0]?.defaultedFields).toEqual(expect.arrayContaining(['platform', 'vehicle']));
      expect(preview.rows[0]?.resolvedVehicleId).toBe(civic.id);
      expect(preview.rows[1]?.defaultedFields).toEqual([]);
      expect(preview.rows[1]?.effectiveValues.platform).toBe('DoorDash');
      expect(preview.rows[1]?.resolvedVehicleId).toBe(prius.id);
      expect(preview.rows[2]?.defaultedFields).toEqual(['platform']);
      expect(preview.rows[2]?.resolvedVehicleId).toBeNull();

      commitImport(db, 'u1', parsed, mapping, 'shift', 'defaults.csv', options);
      const rows = db
        .prepare('SELECT shift_date, platform, vehicle_id FROM shifts WHERE user_id = ? ORDER BY shift_date')
        .all('u1') as Array<{ shift_date: string; platform: string; vehicle_id: string | null }>;
      expect(rows).toEqual([
        { shift_date: '2026-12-10', platform: 'Uber', vehicle_id: civic.id },
        { shift_date: '2026-12-11', platform: 'DoorDash', vehicle_id: prius.id },
        { shift_date: '2026-12-12', platform: 'Uber', vehicle_id: null },
      ]);
    } finally {
      db.close();
    }
  });

  it('rejects unknown vehicles and cross-user vehicle IDs (IDOR protection)', () => {
    const { db, otherCar } = freshDbWithVehicles();
    try {
      const parsed = parseCsv('Date,Category,Amount,Store\n2026-12-10,Supplies,12.00,AutoZone\n');
      const mapping = { date: 'Date', category: 'Category', amount: 'Amount', store: 'Store' };
      const preview = previewImport(db, 'u1', parsed, mapping, 'expense', {
        defaults: { vehicleId: otherCar.id },
      });
      expect(preview.errorCount).toBe(1);
      expect(preview.rows[0]?.fieldErrors.vehicle?.[0]).toContain('Unknown vehicle');

      const previewUnknown = previewImport(db, 'u1', parsed, mapping, 'expense', {
        rowOverrides: { '0': { vehicle: 'Ghost Van' } },
      });
      expect(previewUnknown.errorCount).toBe(1);
      expect(previewUnknown.rows[0]?.fieldErrors.vehicle?.[0]).toContain('Ghost Van');
    } finally {
      db.close();
    }
  });

  it('unblocks duplicate row when the earlier duplicate is excluded', () => {
    const { db } = freshDbWithVehicles();
    try {
      const parsed = parseCsv([
        'Date,Platform,Start,End,Pay,Notes',
        '2026-12-10,Uber,100,140,80.00,first',
        '2026-12-10,Uber,100,140,80.00,keep-this-one',
      ].join('\n'));
      const mapping = {
        date: 'Date', platform: 'Platform', startOdometer: 'Start',
        endOdometer: 'End', gross: 'Pay', notes: 'Notes',
      };
      const before = previewImport(db, 'u1', parsed, mapping, 'shift');
      expect(before).toMatchObject({ validCount: 1, duplicateCount: 1, excludedCount: 0 });
      expect(before.rows[1]?.duplicate).toBe(true);

      const after = previewImport(db, 'u1', parsed, mapping, 'shift', { excludedRowIndexes: [0] });
      expect(after).toMatchObject({ validCount: 1, duplicateCount: 0, excludedCount: 1 });
      expect(after.rows[0]?.excluded).toBe(true);
      expect(after.rows[1]?.duplicate).toBe(false);

      const commit = commitImport(db, 'u1', parsed, mapping, 'shift', 'dedupe.csv', { excludedRowIndexes: [0] });
      expect(commit).toMatchObject({ importedCount: 1, duplicateCount: 0, excludedCount: 1, errors: [] });
      const saved = db.prepare('SELECT notes FROM shifts WHERE user_id = ?').get('u1') as { notes: string };
      expect(saved.notes).toBe('keep-this-one');
    } finally {
      db.close();
    }
  });
});
