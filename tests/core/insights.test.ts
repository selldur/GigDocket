import { describe, expect, it } from 'vitest';
import {
  computeMonthlyTrends,
  computePlatformBreakdown,
} from '../../src/core/insights.js';
import type { Expense, Shift } from '../../src/core/types.js';

function makeShift(
  overrides: Partial<Shift> & Pick<Shift, 'id' | 'shiftDate' | 'platform'>,
): Shift {
  return {
    userId: 'u1',
    startOdometer: 1000,
    endOdometer: 1020,
    grossCents: 4000,
    tipsCents: 1000,
    stopsCount: null,
    notes: '',
    startedAt: `${overrides.shiftDate}T10:00:00.000Z`,
    endedAt: `${overrides.shiftDate}T12:00:00.000Z`,
    durationMinutes: 120,
    createdAt: `${overrides.shiftDate}T12:00:00.000Z`,
    updatedAt: `${overrides.shiftDate}T12:00:00.000Z`,
    ...overrides,
  };
}

function makeExpense(
  overrides: Partial<Expense> & Pick<Expense, 'id' | 'expenseDate' | 'amountCents'>,
): Expense {
  return {
    userId: 'u1',
    category: 'fuel',
    store: 'Shell',
    location: 'Main St',
    odometer: 10000,
    fuelGallons: 10,
    isFullTank: true,
    notes: '',
    receipt: null,
    createdAt: `${overrides.expenseDate}T12:00:00.000Z`,
    updatedAt: `${overrides.expenseDate}T12:00:00.000Z`,
    ...overrides,
  };
}

describe('computePlatformBreakdown', () => {
  it('returns empty array when no shifts are given', () => {
    expect(computePlatformBreakdown([])).toEqual([]);
  });

  it('groups platforms case-insensitively, preserves latest casing, and sorts by total income', () => {
    const shifts: Shift[] = [
      makeShift({
        id: 's1',
        shiftDate: '2026-12-01',
        platform: ' doordash ',
        startOdometer: 100,
        endOdometer: 125, // 25 mi
        grossCents: 3000,
        tipsCents: 1000, // 4000 total
        durationMinutes: 90,
      }),
      makeShift({
        id: 's2',
        shiftDate: '2026-12-10',
        platform: 'DoorDash',
        startOdometer: 200,
        endOdometer: 225, // 25 mi (50 total)
        grossCents: 4000,
        tipsCents: 2000, // 6000 total (10000 combined, 30% tips)
        durationMinutes: 150, // 240 min = 4 hr -> $25.00/hr
      }),
      makeShift({
        id: 's3',
        shiftDate: '2026-12-05',
        platform: 'Uber Eats',
        startOdometer: 300,
        endOdometer: 340, // 40 mi
        grossCents: 6000,
        tipsCents: 6000, // 12000 total, 50% tips, $3.00/mi
        durationMinutes: 180, // 3 hr -> $40.00/hr
      }),
      makeShift({
        id: 's4',
        shiftDate: '2026-12-06',
        platform: '   ',
      }),
    ];

    const result = computePlatformBreakdown(shifts);
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({
      platform: 'Uber Eats',
      shiftCount: 1,
      totalMiles: 40,
      totalDurationMinutes: 180,
      grossCents: 6000,
      tipsCents: 6000,
      totalIncomeCents: 12000,
      tipRatioPercent: 50,
      dollarsPerMile: 3,
      dollarsPerHour: 40,
    });
    expect(result[1]).toEqual({
      platform: 'DoorDash',
      shiftCount: 2,
      totalMiles: 50,
      totalDurationMinutes: 240,
      grossCents: 7000,
      tipsCents: 3000,
      totalIncomeCents: 10000,
      tipRatioPercent: 30,
      dollarsPerMile: 2,
      dollarsPerHour: 25,
    });
  });

  it('returns null rates when miles, duration, or income are zero', () => {
    const result = computePlatformBreakdown([
      makeShift({
        id: 's1',
        shiftDate: '2026-12-01',
        platform: 'Instacart',
        startOdometer: 100,
        endOdometer: 100,
        grossCents: 0,
        tipsCents: 0,
        startedAt: null,
        endedAt: null,
        durationMinutes: null,
      }),
    ]);

    expect(result).toEqual([
      {
        platform: 'Instacart',
        shiftCount: 1,
        totalMiles: 0,
        totalDurationMinutes: 0,
        grossCents: 0,
        tipsCents: 0,
        totalIncomeCents: 0,
        tipRatioPercent: null,
        dollarsPerMile: null,
        dollarsPerHour: null,
      },
    ]);
  });

  it('attributes multi-app shift splits proportionally without double counting', () => {
    const splitShift = makeShift({
      id: 'split-1',
      shiftDate: '2026-12-12',
      platform: 'DoorDash + Uber',
      startOdometer: 100,
      endOdometer: 200, // 100 mi
      grossCents: 7000,
      tipsCents: 3000, // $100 total
      durationMinutes: 200,
      splits: [
        { id: 'l1', platform: 'DoorDash', grossCents: 5000, tipsCents: 2500, sortOrder: 0 }, // 75%
        { id: 'l2', platform: 'Uber', grossCents: 2000, tipsCents: 500, sortOrder: 1 }, // 25%
      ],
    });

    const result = computePlatformBreakdown([splitShift]);
    expect(result).toHaveLength(2);
    expect(result[0]?.platform).toBe('DoorDash');
    expect(result[0]?.totalIncomeCents).toBe(7500);
    expect(result[0]?.totalMiles).toBe(75);
    expect(result[0]?.totalDurationMinutes).toBe(150);
    expect(result[0]?.shiftCount).toBe(1);

    expect(result[1]?.platform).toBe('Uber');
    expect(result[1]?.totalIncomeCents).toBe(2500);
    expect(result[1]?.totalMiles).toBe(25);
    expect(result[1]?.totalDurationMinutes).toBe(50);
    expect(result[1]?.shiftCount).toBe(1);
  });
});

describe('computeMonthlyTrends', () => {
  it('returns empty summary when there are no shifts or expenses', () => {
    expect(computeMonthlyTrends([], [])).toEqual({
      months: [],
      hasMultipleMonths: false,
    });
  });

  it('marks single-month history with hasMultipleMonths=false', () => {
    const res = computeMonthlyTrends(
      [makeShift({ id: 's1', shiftDate: '2026-12-05', platform: 'Uber' })],
      [],
    );
    expect(res.hasMultipleMonths).toBe(false);
    expect(res.months).toHaveLength(1);
    expect(res.months[0]?.month).toBe('2026-12');
    expect(res.months[0]?.netCents).toBe(5000);
  });

  it('bridges partial and full-tank fuel intervals across month boundaries', () => {
    const shifts = [
      makeShift({
        id: 's-nov',
        shiftDate: '2026-11-15',
        platform: 'DoorDash',
        startOdometer: 20000,
        endOdometer: 20100,
        grossCents: 15000,
        tipsCents: 5000,
        durationMinutes: 300, // 5h -> $40/hr
      }),
      makeShift({
        id: 's-dec',
        shiftDate: '2026-12-10',
        platform: 'Uber Eats',
        startOdometer: 20100,
        endOdometer: 20200,
        grossCents: 12000,
        tipsCents: 3000,
        durationMinutes: 240, // 4h -> $37.50/hr
      }),
    ];

    const expenses = [
      // Nov full tank (anchor)
      makeExpense({
        id: 'f-nov-full',
        expenseDate: '2026-11-10',
        amountCents: 3500,
        odometer: 20000,
        fuelGallons: 10,
        isFullTank: true,
      }),
      // Nov partial top-off
      makeExpense({
        id: 'f-nov-partial',
        expenseDate: '2026-11-28',
        amountCents: 1400,
        odometer: 20120,
        fuelGallons: 4,
        isFullTank: false,
      }),
      // Dec closing full tank: 450 mi / (4 + 8 = 12 gal) = 37.5 MPG; $42 / 450 = $0.093/mi
      makeExpense({
        id: 'f-dec-full',
        expenseDate: '2026-12-06',
        amountCents: 2800,
        odometer: 20450,
        fuelGallons: 8,
        isFullTank: true,
      }),
    ];

    const res = computeMonthlyTrends(shifts, expenses);
    expect(res.hasMultipleMonths).toBe(true);
    expect(res.months).toHaveLength(2);

    const nov = res.months[0];
    const dec = res.months[1];
    expect(nov?.month).toBe('2026-11');
    expect(nov?.netCents).toBe(20000 - 4900);
    expect(nov?.avgMpg).toBeNull();
    expect(nov?.fuelFillUpCount).toBe(2);
    expect(nov?.fuelIntervalCount).toBe(0);
    expect(nov?.avgPricePerGallon).toBe(3.5);

    expect(dec?.month).toBe('2026-12');
    expect(dec?.netCents).toBe(15000 - 2800);
    expect(dec?.dollarsPerHour).toBe(37.5);
    expect(dec?.avgMpg).toBe(37.5);
    expect(dec?.fuelCostPerMile).toBe(0.093);
    expect(dec?.fuelFillUpCount).toBe(1);
    expect(dec?.fuelIntervalCount).toBe(1);
  });

  it('truncates older months when exceeding maxMonths', () => {
    const shifts = [
      makeShift({ id: 's1', shiftDate: '2026-08-01', platform: 'Uber' }),
      makeShift({ id: 's2', shiftDate: '2026-09-01', platform: 'Uber' }),
      makeShift({ id: 's3', shiftDate: '2026-10-01', platform: 'Uber' }),
      makeShift({ id: 's4', shiftDate: '2026-11-01', platform: 'Uber' }),
    ];

    const res = computeMonthlyTrends(shifts, [], [], 2);
    expect(res.hasMultipleMonths).toBe(true);
    expect(res.months.map((m) => m.month)).toEqual(['2026-10', '2026-11']);
  });
});
