import { describe, expect, it } from 'vitest';
import {
  computeFuelEconomy,
  emptyFuelEconomySummary,
} from '../../src/core/fuel.js';
import type { Expense } from '../../src/core/types.js';

function makeFuelExpense(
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

describe('computeFuelEconomy', () => {
  it('returns empty summary when there are no fuel expenses', () => {
    const res = computeFuelEconomy([
      {
        id: 'm1',
        userId: 'u1',
        expenseDate: '2026-12-28',
        category: 'maintenance',
        amountCents: 5000,
        store: 'AutoZone',
        location: '',
        odometer: 50000,
        fuelGallons: null,
        isFullTank: null,
        notes: '',
        receipt: null,
        createdAt: '2026-12-28T12:00:00.000Z',
        updatedAt: '2026-12-28T12:00:00.000Z',
      },
    ]);

    expect(res.summary).toEqual(emptyFuelEconomySummary());
    expect(res.intervalsByExpenseId.size).toBe(0);
  });

  it('tracks warming-up state for a single full fill-up without intervals', () => {
    const f1 = makeFuelExpense({
      id: 'f1',
      expenseDate: '2026-12-20',
      amountCents: 3500,
      odometer: 50000,
      fuelGallons: 10,
    });
    const res = computeFuelEconomy([f1]);

    expect(res.summary).toEqual({
      fillUpCount: 1,
      fullTankCount: 1,
      partialCount: 0,
      intervalCount: 0,
      trackedMiles: 0,
      totalGallons: 10,
      totalFuelCents: 3500,
      avgPricePerGallon: 3.5,
      avgMpg: null,
      fuelCostPerMile: null,
      lastTankMpg: null,
      lastTankCostPerMile: null,
      lastTankDeltaMpg: null,
      pendingPartialCount: 0,
    });
    expect(res.intervalsByExpenseId.size).toBe(0);
  });

  it('computes full-to-full MPG, fuel $/mi, and lastTankDeltaMpg across 3 fill-ups', () => {
    const f1 = makeFuelExpense({
      id: 'f1',
      expenseDate: '2026-12-20',
      amountCents: 3500,
      odometer: 50000,
      fuelGallons: 10,
    });
    const f2 = makeFuelExpense({
      id: 'f2',
      expenseDate: '2026-12-24',
      amountCents: 3600,
      odometer: 50300, // 300 mi / 10 gal = 30.0 MPG, $0.12/mi
      fuelGallons: 10,
    });
    const f3 = makeFuelExpense({
      id: 'f3',
      expenseDate: '2026-12-28',
      amountCents: 3700,
      odometer: 50630, // 330 mi / 10 gal = 33.0 MPG, $0.112/mi
      fuelGallons: 10,
    });

    // Pass unsorted to verify chronological sorting
    const res = computeFuelEconomy([f3, f1, f2]);
    // Combined: 630 mi / 20 gal = 31.5 MPG; $73.00 / 630 mi = $0.116/mi
    // Last tank: 33.0 MPG; delta = 33.0 - 31.5 = +1.5
    expect(res.summary.fillUpCount).toBe(3);
    expect(res.summary.intervalCount).toBe(2);
    expect(res.summary.trackedMiles).toBe(630);
    expect(res.summary.totalGallons).toBe(30);
    expect(res.summary.totalFuelCents).toBe(10800);
    expect(res.summary.avgPricePerGallon).toBe(3.6);
    expect(res.summary.avgMpg).toBe(31.5);
    expect(res.summary.fuelCostPerMile).toBe(0.116);
    expect(res.summary.lastTankMpg).toBe(33);
    expect(res.summary.lastTankCostPerMile).toBe(0.112);
    expect(res.summary.lastTankDeltaMpg).toBe(1.5);
    expect(res.summary.pendingPartialCount).toBe(0);

    expect(res.intervalsByExpenseId.get('f1')).toBeUndefined();
    expect(res.intervalsByExpenseId.get('f2')).toEqual({
      expenseId: 'f2',
      miles: 300,
      gallons: 10,
      costCents: 3600,
      mpg: 30,
      costPerMile: 0.12,
      mergedPartialCount: 0,
    });
    expect(res.intervalsByExpenseId.get('f3')?.mpg).toBe(33);
  });

  it('merges consecutive partial fill-ups into the next full tank and tracks pending partials', () => {
    const f1 = makeFuelExpense({
      id: 'f1',
      expenseDate: '2026-12-10',
      amountCents: 3500,
      odometer: 10000,
      fuelGallons: 10,
      isFullTank: true,
    });
    const p1 = makeFuelExpense({
      id: 'p1',
      expenseDate: '2026-12-12',
      amountCents: 1400,
      odometer: 10120,
      fuelGallons: 4,
      isFullTank: false,
    });
    const p2 = makeFuelExpense({
      id: 'p2',
      expenseDate: '2026-12-14',
      amountCents: 1050,
      odometer: 10200,
      fuelGallons: 3,
      isFullTank: false,
    });
    const f2 = makeFuelExpense({
      id: 'f2',
      expenseDate: '2026-12-16',
      amountCents: 2800,
      odometer: 10450, // 450 mi / (4 + 3 + 8 = 15 gal) = 30.0 MPG; cost = 5250c ($52.50) -> $0.117/mi
      fuelGallons: 8,
      isFullTank: true,
    });
    const pTrailing = makeFuelExpense({
      id: 'p3',
      expenseDate: '2026-12-18',
      amountCents: 1200,
      odometer: 10550,
      fuelGallons: 3.5,
      isFullTank: false,
    });

    const res = computeFuelEconomy([f1, p1, p2, f2, pTrailing]);
    expect(res.summary.fillUpCount).toBe(5);
    expect(res.summary.fullTankCount).toBe(2);
    expect(res.summary.partialCount).toBe(3);
    expect(res.summary.intervalCount).toBe(1);
    expect(res.summary.trackedMiles).toBe(450);
    expect(res.summary.avgMpg).toBe(30);
    expect(res.summary.fuelCostPerMile).toBe(0.117);
    expect(res.summary.pendingPartialCount).toBe(1);

    expect(res.intervalsByExpenseId.get('p1')).toBeUndefined();
    expect(res.intervalsByExpenseId.get('p2')).toBeUndefined();
    expect(res.intervalsByExpenseId.get('f2')).toEqual({
      expenseId: 'f2',
      miles: 450,
      gallons: 15,
      costCents: 5250,
      mpg: 30,
      costPerMile: 0.117,
      mergedPartialCount: 2,
    });
  });

  it('ignores early partials logged before the first full-tank anchor', () => {
    const earlyPartial = makeFuelExpense({
      id: 'p0',
      expenseDate: '2026-12-01',
      amountCents: 1500,
      odometer: 9900,
      fuelGallons: 4,
      isFullTank: false,
    });
    const f1 = makeFuelExpense({
      id: 'f1',
      expenseDate: '2026-12-05',
      amountCents: 3500,
      odometer: 10000,
      fuelGallons: 10,
      isFullTank: true,
    });
    const f2 = makeFuelExpense({
      id: 'f2',
      expenseDate: '2026-12-10',
      amountCents: 3500,
      odometer: 10300,
      fuelGallons: 10,
      isFullTank: true,
    });

    const res = computeFuelEconomy([earlyPartial, f1, f2]);
    expect(res.summary.intervalCount).toBe(1);
    expect(res.summary.trackedMiles).toBe(300);
    expect(res.summary.avgMpg).toBe(30);
    expect(res.intervalsByExpenseId.get('f2')?.mergedPartialCount).toBe(0);
  });

  it('primes period calculations with anchorExpenses without inflating period spend', () => {
    const priorFull = makeFuelExpense({
      id: 'a1',
      expenseDate: '2026-11-28',
      amountCents: 3600,
      odometer: 20000,
      fuelGallons: 10,
      isFullTank: true,
    });
    const priorPartial = makeFuelExpense({
      id: 'a2',
      expenseDate: '2026-11-30',
      amountCents: 1400,
      odometer: 20120,
      fuelGallons: 4,
      isFullTank: false,
    });
    const decFull = makeFuelExpense({
      id: 'd1',
      expenseDate: '2026-12-04',
      amountCents: 2800,
      odometer: 20450,
      fuelGallons: 8,
      isFullTank: true,
    });

    const res = computeFuelEconomy([decFull], [priorFull, priorPartial, decFull]);
    expect(res.summary.fillUpCount).toBe(1);
    expect(res.summary.totalFuelCents).toBe(2800);
    expect(res.summary.totalGallons).toBe(8);
    expect(res.summary.intervalCount).toBe(1);
    expect(res.summary.trackedMiles).toBe(450);
    expect(res.summary.avgMpg).toBe(37.5); // 450 / (4 + 8) = 37.5
    expect(res.summary.fuelCostPerMile).toBe(0.093); // (1400 + 2800) / 100 / 450
  });

  it('skips non-positive odometer typos and legacy null odometer/gallons safely', () => {
    const legacyNull = makeFuelExpense({
      id: 'leg',
      expenseDate: '2026-12-01',
      amountCents: 2000,
      odometer: null,
      fuelGallons: null,
      isFullTank: null,
    });
    const f1 = makeFuelExpense({
      id: 'f1',
      expenseDate: '2026-12-02',
      amountCents: 3500,
      odometer: 30500,
      fuelGallons: 10,
    });
    const typoLowerOdo = makeFuelExpense({
      id: 'f2',
      expenseDate: '2026-12-05',
      amountCents: 3500,
      odometer: 30400, // lower than f1
      fuelGallons: 10,
    });

    const res = computeFuelEconomy([legacyNull, f1, typoLowerOdo]);
    expect(res.summary.fillUpCount).toBe(3);
    expect(res.summary.totalFuelCents).toBe(9000);
    expect(res.summary.intervalCount).toBe(0);
    expect(res.summary.avgMpg).toBeNull();
    expect(res.summary.fuelCostPerMile).toBeNull();
  });

  it('merges same-odometer partial top-offs instead of dropping the anchor chain', () => {
    const f1 = makeFuelExpense({
      id: 'f1',
      expenseDate: '2026-12-01',
      amountCents: 3500,
      odometer: 10000,
      fuelGallons: 10,
      isFullTank: true,
    });
    const p1 = makeFuelExpense({
      id: 'p1',
      expenseDate: '2026-12-03',
      amountCents: 1000,
      odometer: 10150,
      fuelGallons: 3,
      isFullTank: false,
      createdAt: '2026-12-03T10:00:00.000Z',
    });
    const p2SameOdo = makeFuelExpense({
      id: 'p2',
      expenseDate: '2026-12-03',
      amountCents: 700,
      odometer: 10150, // Same odometer split receipt / top-off
      fuelGallons: 2,
      isFullTank: false,
      createdAt: '2026-12-03T10:05:00.000Z',
    });
    const f2 = makeFuelExpense({
      id: 'f2',
      expenseDate: '2026-12-06',
      amountCents: 2100,
      odometer: 10360, // 360 mi / (3 + 2 + 7 = 12 gal) = 30.0 MPG
      fuelGallons: 7,
      isFullTank: true,
    });

    const res = computeFuelEconomy([f1, p1, p2SameOdo, f2]);
    expect(res.summary.intervalCount).toBe(1);
    expect(res.summary.avgMpg).toBe(30);
    expect(res.intervalsByExpenseId.get('f2')).toEqual({
      expenseId: 'f2',
      miles: 360,
      gallons: 12,
      costCents: 3800,
      mpg: 30,
      costPerMile: 0.106,
      mergedPartialCount: 2,
    });
  });

  it('supports same-odometer partial top-offs in anchorExpenses before a history page', () => {
    const priorFull = makeFuelExpense({
      id: 'a1',
      expenseDate: '2026-11-20',
      amountCents: 3000,
      odometer: 20000,
      fuelGallons: 9,
      isFullTank: true,
    });
    const priorPartialA = makeFuelExpense({
      id: 'a2',
      expenseDate: '2026-11-25',
      amountCents: 1000,
      odometer: 20100,
      fuelGallons: 3,
      isFullTank: false,
      createdAt: '2026-11-25T09:00:00.000Z',
    });
    const priorPartialB = makeFuelExpense({
      id: 'a3',
      expenseDate: '2026-11-25',
      amountCents: 700,
      odometer: 20100, // Same odometer as a2
      fuelGallons: 2,
      isFullTank: false,
      createdAt: '2026-11-25T09:05:00.000Z',
    });
    const pageFirstFull = makeFuelExpense({
      id: 'p1',
      expenseDate: '2026-12-01',
      amountCents: 1800,
      odometer: 20300, // 300 mi / (3 + 2 + 5 = 10 gal) = 30.0 MPG
      fuelGallons: 5,
      isFullTank: true,
    });

    const res = computeFuelEconomy(
      [pageFirstFull],
      [priorFull, priorPartialA, priorPartialB],
    );
    expect(res.intervalsByExpenseId.get('p1')?.mpg).toBe(30);
    expect(res.intervalsByExpenseId.get('p1')?.mergedPartialCount).toBe(2);
  });
});
