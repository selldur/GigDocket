import { describe, expect, it } from 'vitest';
import {
  buildShiftTimestamps,
  computeIrsDeductionCents,
  formatCents,
  formatDuration,
  formatElapsed,
  formatFuelCostPerMile,
  formatGallons,
  formatMiles,
  formatMpg,
  formatPricePerGallon,
  localDateFromIsoTimestamp,
  parseDecimalInput,
  parseDollarsToCents,
} from '../../src/web/utils/format.js';

describe('Web formatting & input parsing utils', () => {
  it('formats money, miles, gallons, MPG, and IRS deductions cleanly', () => {
    expect(formatCents(8500)).toBe('$85.00');
    expect(formatCents(-1250)).toBe('-$12.50');
    expect(formatMiles(12)).toBe('12');
    expect(formatMiles(12.34)).toBe('12.3');
    expect(formatGallons(10.5)).toBe('10.50');
    expect(formatGallons(0)).toBe('0.00');
    expect(formatMpg(29.54)).toBe('29.5 mpg');
    expect(formatFuelCostPerMile(0.12)).toBe('$0.12/mi');
    expect(formatPricePerGallon(3490, 10)).toBe('$3.49/gal');
    expect(formatPricePerGallon(0, 10)).toBe('$0.00/gal');
    expect(formatPricePerGallon(3490, 0)).toBeNull();
    expect(computeIrsDeductionCents(100, 70)).toBe(7000);
  });

  it('parses dollar and decimal user inputs safely', () => {
    expect(parseDollarsToCents('$42.50')).toBe(4250);
    expect(parseDollarsToCents('1,200.5')).toBe(120050);
    expect(parseDollarsToCents('-5.00')).toBeNull();
    expect(parseDollarsToCents('abc')).toBeNull();
    expect(parseDecimalInput('42,180.5')).toBe(42180.5);
    expect(parseDecimalInput('')).toBeNull();
  });

  it('formats durations, elapsed time, and overnight shift timestamps', () => {
    expect(formatDuration(45)).toBe('45m');
    expect(formatDuration(120)).toBe('2h');
    expect(formatDuration(195)).toBe('3h 15m');

    const start = '2026-12-28T10:00:00.000Z';
    expect(formatElapsed(start, Date.parse('2026-12-28T11:25:00.000Z'))).toBe(
      '1:25:00',
    );

    const sameDay = buildShiftTimestamps('2026-12-28', '09:00', '12:30');
    expect(sameDay?.overnight).toBe(false);
    expect(sameDay?.durationMinutes).toBe(210);

    const overnight = buildShiftTimestamps('2026-12-28', '22:00', '01:30');
    expect(overnight?.overnight).toBe(true);
    expect(overnight?.durationMinutes).toBe(210);

    expect(buildShiftTimestamps('2026-02-30', '09:00', '10:00')).toBeNull();
    expect(localDateFromIsoTimestamp('not-a-date')).toBeNull();

    // Round-trip overnight shift anchored to startedAt local date (no +24h drift).
    const initial = buildShiftTimestamps('2026-12-28', '22:00', '01:30');
    expect(initial).not.toBeNull();
    const anchoredDate = localDateFromIsoTimestamp(initial!.startedAt);
    expect(anchoredDate).toBe('2026-12-28');
    const roundTripped = buildShiftTimestamps(anchoredDate!, '22:00', '01:30');
    expect(roundTripped).toEqual(initial);
  });
});
