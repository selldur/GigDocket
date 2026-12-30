import { describe, expect, it } from 'vitest';
import {
  buildExpensesCsv,
  buildShiftsCsv,
  escapeCsvCell,
} from '../../src/web/desktop/csvExport.js';
import type { Expense, Shift } from '../../src/web/api/types.js';

describe('desktop csvExport', () => {
  it('neutralizes formula injection and escapes commas/quotes', () => {
    expect(escapeCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell('+1+2')).toBe("'+1+2");
    expect(escapeCsvCell('-cmd')).toBe("'-cmd");
    expect(escapeCsvCell('@evil')).toBe("'@evil");
    expect(escapeCsvCell('hello, "world"')).toBe('"hello, ""world"""');
    expect(escapeCsvCell(null)).toBe('');
  });

  it('exports shifts with expected columns and safe notes', () => {
    const shift: Shift = {
      id: 's1',
      userId: 'u1',
      shiftDate: '2026-12-28',
      platform: 'DoorDash',
      startOdometer: 100,
      endOdometer: 140,
      grossCents: 3500,
      tipsCents: 1500,
      stopsCount: 5,
      vehicleId: null,
      notes: '=HYPERLINK("http://x")',
      startedAt: null,
      endedAt: null,
      durationMinutes: 90,
      createdAt: '',
      updatedAt: '',
    };
    const csv = buildShiftsCsv([shift]);
    const lines = csv.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("'=HYPERLINK(");
    expect(lines[1]).toContain('50.00');
  });

  it('exports expenses with expected category labels', () => {
    const exp: Expense = {
      id: 'e1',
      userId: 'u1',
      expenseDate: '2026-12-28',
      category: 'parking_tolls',
      amountCents: 1250,
      odometer: null,
      fuelGallons: null,
      isFullTank: false,
      vehicleId: null,
      store: 'City Garage',
      location: 'Downtown',
      notes: 'Evening shift',
      receipt: null,
      createdAt: '',
      updatedAt: '',
    };
    const csv = buildExpensesCsv([exp]);
    expect(csv).toContain('Parking & Tolls');
    expect(csv).toContain('12.50');
  });
});
