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
  formatShiftSplitsSummary,
  localDateFromIsoTimestamp,
  parseDecimalInput,
  parseDollarsToCents,
  parseStopsInput,
  startOfWeekIsoDate,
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

  it('computes startOfWeekIsoDate for Mon–Sun and Sun–Sat preferences across boundaries', () => {
    // Sunday Dec 27, 2026
    const sunday = new Date(2026, 11, 27, 12, 0, 0);
    expect(startOfWeekIsoDate('mon', sunday)).toBe('2026-12-21');
    expect(startOfWeekIsoDate('sun', sunday)).toBe('2026-12-27');

    // Monday Dec 28, 2026
    const monday = new Date(2026, 11, 28, 12, 0, 0);
    expect(startOfWeekIsoDate('mon', monday)).toBe('2026-12-28');
    expect(startOfWeekIsoDate('sun', monday)).toBe('2026-12-27');

    // Wednesday Dec 30, 2026
    const wednesday = new Date(2026, 11, 30, 12, 0, 0);
    expect(startOfWeekIsoDate('mon', wednesday)).toBe('2026-12-28');
    expect(startOfWeekIsoDate('sun', wednesday)).toBe('2026-12-27');
  });

  it('parses optional stops counts and formats split summaries', () => {
    expect(parseStopsInput('')).toBeNull();
    expect(parseStopsInput('  ')).toBeNull();
    expect(parseStopsInput('0')).toBe(0);
    expect(parseStopsInput('14')).toBe(14);
    expect(parseStopsInput('-1')).toBe('invalid');
    expect(parseStopsInput('3.5')).toBe('invalid');
    expect(parseStopsInput('abc')).toBe('invalid');
    expect(parseStopsInput('10001')).toBe('invalid');

    expect(
      formatShiftSplitsSummary([
        { id: '1', platform: 'DoorDash', grossCents: 4000, tipsCents: 1500, sortOrder: 0 },
        { id: '2', platform: 'Uber', grossCents: 2500, tipsCents: 500, sortOrder: 1 },
      ]),
    ).toBe('DoorDash $55.00 · Uber $30.00');
  });
});
