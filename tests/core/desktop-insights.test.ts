import { describe, expect, it } from 'vitest';
import {
  computeBestTimeSlots,
  computeVehicleCostComparison,
  hourToDaypart,
} from '../../src/core/desktopInsights.js';
import type { Expense, Shift } from '../../src/core/types.js';

function makeShift(overrides: Partial<Shift> = {}): Shift {
  return {
    id: overrides.id ?? 's-1',
    userId: 'u-1',
    shiftDate: overrides.shiftDate ?? '2026-12-28',
    platform: overrides.platform ?? 'DoorDash',
    startOdometer: overrides.startOdometer ?? 1000,
    endOdometer: overrides.endOdometer ?? 1050,
    grossCents: overrides.grossCents ?? 4000,
    tipsCents: overrides.tipsCents ?? 2000,
    stopsCount: overrides.stopsCount ?? 4,
    vehicleId: null,
    notes: '',
    startedAt:
      'startedAt' in overrides
        ? (overrides.startedAt ?? null)
        : new Date(2026, 11, 28, 17, 30).toISOString(),
    endedAt:
      'endedAt' in overrides
        ? (overrides.endedAt ?? null)
        : new Date(2026, 11, 28, 19, 30).toISOString(),
    durationMinutes:
      'durationMinutes' in overrides
        ? (overrides.durationMinutes ?? null)
        : 120,
    createdAt: '2026-12-28T17:30:00.000Z',
    updatedAt: '2026-12-28T19:30:00.000Z',
  };
}

function makeExpense(overrides: Partial<Expense> = {}): Expense {
  return {
    id: overrides.id ?? 'e-1',
    userId: 'u-1',
    expenseDate: overrides.expenseDate ?? '2026-12-28',
    category: overrides.category ?? 'fuel',
    amountCents: overrides.amountCents ?? 3500,
    odometer: overrides.odometer ?? 1050,
    fuelGallons: null,
    isFullTank: false,
    vehicleId: null,
    store: '',
    location: '',
    notes: '',
    receipt: null,
    createdAt: '2026-12-28T18:00:00.000Z',
    updatedAt: '2026-12-28T18:00:00.000Z',
  };
}

describe('desktopInsights', () => {
  it('maps local hours to driving dayparts accurately', () => {
    expect(hourToDaypart(5)).toBe('morning');
    expect(hourToDaypart(10)).toBe('morning');
    expect(hourToDaypart(11)).toBe('lunch');
    expect(hourToDaypart(14)).toBe('afternoon');
    expect(hourToDaypart(17)).toBe('dinner');
    expect(hourToDaypart(21)).toBe('dinner');
    expect(hourToDaypart(22)).toBe('late_night');
    expect(hourToDaypart(2)).toBe('late_night');
  });

  it('computes empty state cleanly when there are no shifts', () => {
    const result = computeBestTimeSlots([]);
    expect(result.cells).toHaveLength(35);
    expect(result.bestSlot).toBeNull();
    expect(result.maxDollarsPerHour).toBe(0);
    expect(result.timedShiftCount).toBe(0);
    expect(result.untimedShiftCount).toBe(0);
  });

  it('separates untimed shifts and prefers reliable slots (>= 2 shifts)', () => {
    const monDinner1 = makeShift({
      id: 'm1',
      startedAt: new Date(2026, 11, 28, 17, 0).toISOString(),
      durationMinutes: 120,
      grossCents: 4000,
      tipsCents: 2000, // $30/hr
    });
    const monDinner2 = makeShift({
      id: 'm2',
      startedAt: new Date(2026, 11, 21, 18, 0).toISOString(),
      durationMinutes: 60,
      grossCents: 2000,
      tipsCents: 1600, // $36/hr -> combined $96 / 3h = $32/hr
    });
    const tueLunchSingle = makeShift({
      id: 't1',
      startedAt: new Date(2026, 11, 29, 12, 0).toISOString(),
      durationMinutes: 30,
      grossCents: 1500,
      tipsCents: 1500, // $60/hr, low sample (1 shift)
    });
    const untimed = makeShift({
      id: 'u1',
      startedAt: null,
      durationMinutes: null,
    });

    const result = computeBestTimeSlots([
      monDinner1,
      monDinner2,
      tueLunchSingle,
      untimed,
    ]);

    expect(result.timedShiftCount).toBe(3);
    expect(result.untimedShiftCount).toBe(1);
    expect(result.maxDollarsPerHour).toBe(60);
    // Should pick reliable Monday Dinner ($32/hr) over single-shift Tuesday Lunch ($60/hr)
    expect(result.bestSlot?.weekday).toBe(1);
    expect(result.bestSlot?.daypart).toBe('dinner');
    expect(result.bestSlot?.dollarsPerHour).toBe(32);
    expect(result.bestSlot?.lowSample).toBe(false);

    const tueCell = result.cells.find(
      (c) => c.weekday === 2 && c.daypart === 'lunch',
    );
    expect(tueCell?.lowSample).toBe(true);
    expect(tueCell?.dollarsPerHour).toBe(60);
  });

  it('compares actual vehicle expenses vs IRS standard mileage accurately', () => {
    const expenses = [
      makeExpense({ id: 'e1', category: 'fuel', amountCents: 4000 }),
      makeExpense({ id: 'e2', category: 'maintenance', amountCents: 2000 }),
      makeExpense({ id: 'e3', category: 'phone', amountCents: 5000 }), // non-vehicle
    ];

    // 200 miles * $0.70 = $140.00 IRS vs $60.00 actual vehicle cost
    const cmp = computeVehicleCostComparison(200, expenses, 70);
    expect(cmp.actualVehicleCostCents).toBe(6000);
    expect(cmp.nonVehicleExpenseCents).toBe(5000);
    expect(cmp.vehicleExpenseCount).toBe(2);
    expect(cmp.actualCostPerMile).toBe(0.3);
    expect(cmp.irsRatePerMile).toBe(0.7);
    expect(cmp.irsDeductionCents).toBe(14000);
    expect(cmp.deltaCents).toBe(8000);
    expect(cmp.recommendedMethod).toBe('irs');

    // Zero miles avoids division by zero
    const zeroMiles = computeVehicleCostComparison(0, expenses, 70);
    expect(zeroMiles.actualCostPerMile).toBeNull();
    expect(zeroMiles.irsDeductionCents).toBe(0);
    expect(zeroMiles.recommendedMethod).toBe('actual');
  });
});
