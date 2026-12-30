import { describe, expect, it } from 'vitest';
import { emptyFuelEconomySummary } from '../../src/core/fuel.js';
import { computeSummary } from '../../src/core/summary.js';
import type { Expense, Shift } from '../../src/core/types.js';
import {
  computeDurationMinutes,
  isoDateSchema,
  isoTimestampSchema,
  newExpenseSchema,
  newShiftSchema,
  parseEnvConfig,
  startShiftSchema,
  updateActiveShiftSchema,
  updatePreferencesSchema,
} from '../../src/core/validation.js';

describe('isoDateSchema', () => {
  it('accepts valid YYYY-MM-DD dates and rejects invalid calendar dates', () => {
    expect(isoDateSchema.safeParse('2026-02-28').success).toBe(true);
    expect(isoDateSchema.safeParse('2024-02-29').success).toBe(true);
    expect(isoDateSchema.safeParse('2026-02-30').success).toBe(false);
    expect(isoDateSchema.safeParse('2026-13-01').success).toBe(false);
    expect(isoDateSchema.safeParse('02-28-2026').success).toBe(false);
  });
});

describe('isoTimestampSchema & computeDurationMinutes', () => {
  it('validates ISO-8601 timestamps and computes rounded durations', () => {
    expect(isoTimestampSchema.safeParse('2026-12-27T10:15:00Z').success).toBe(true);
    expect(isoTimestampSchema.safeParse('2026-12-27T10:15:00-05:00').success).toBe(true);
    expect(isoTimestampSchema.safeParse('2026-02-30T10:15:00Z').success).toBe(false);
    expect(isoTimestampSchema.safeParse('2026-12-27 10:15:00').success).toBe(false);

    expect(
      computeDurationMinutes('2026-12-27T10:00:00Z', '2026-12-27T12:30:30Z'),
    ).toBe(151);
    expect(() =>
      computeDurationMinutes('2026-12-27T12:00:00Z', '2026-12-27T10:00:00Z'),
    ).toThrow();
    expect(() =>
      computeDurationMinutes('not-a-date', '2026-12-27T10:00:00Z'),
    ).toThrow();
  });
});

describe('newShiftSchema', () => {
  it('enforces endOdometer > startOdometer and non-negative integer cents', () => {
    const valid = newShiftSchema.safeParse({
      shiftDate: '2026-12-27',
      platform: 'Uber Eats',
      startOdometer: 12000.5,
      endOdometer: 12042.8,
      grossCents: 6550,
      tipsCents: 1825,
      notes: 'Dinner rush',
    });
    expect(valid.success).toBe(true);

    const equalOdo = newShiftSchema.safeParse({
      shiftDate: '2026-12-27',
      platform: 'DoorDash',
      startOdometer: 1000,
      endOdometer: 1000,
      grossCents: 2000,
    });
    expect(equalOdo.success).toBe(false);

    const reverseOdo = newShiftSchema.safeParse({
      shiftDate: '2026-12-27',
      platform: 'DoorDash',
      startOdometer: 1050,
      endOdometer: 1040,
      grossCents: 2000,
    });
    expect(reverseOdo.success).toBe(false);

    const negativeOdo = newShiftSchema.safeParse({
      shiftDate: '2026-12-27',
      platform: 'DoorDash',
      startOdometer: -5,
      endOdometer: 10,
      grossCents: 2000,
    });
    expect(negativeOdo.success).toBe(false);

    const floatCents = newShiftSchema.safeParse({
      shiftDate: '2026-12-27',
      platform: 'DoorDash',
      startOdometer: 100,
      endOdometer: 110,
      grossCents: 20.5,
    });
    expect(floatCents.success).toBe(false);
  });
});

describe('newExpenseSchema', () => {
  it('requires positive integer cents, valid category, odometer for car expenses, and gallons for fuel', () => {
    expect(
      newExpenseSchema.safeParse({
        expenseDate: '2026-12-27',
        category: 'fuel',
        amountCents: 4215,
        store: '  Shell  ',
        location: '  Main St  ',
        odometer: 54321,
        fuelGallons: 12.5,
      }).success,
    ).toBe(true);

    // Fuel requires fuelGallons
    expect(
      newExpenseSchema.safeParse({
        expenseDate: '2026-12-27',
        category: 'fuel',
        amountCents: 4215,
        odometer: 54321,
      }).success,
    ).toBe(false);

    // Car category requires odometer
    expect(
      newExpenseSchema.safeParse({
        expenseDate: '2026-12-27',
        category: 'maintenance',
        amountCents: 4215,
      }).success,
    ).toBe(false);

    // Non-car & overhead categories skip odometer
    for (const overhead of ['non_car', 'phone', 'insurance', 'supplies', 'parking_tolls', 'other'] as const) {
      expect(
        newExpenseSchema.safeParse({
          expenseDate: '2026-12-27',
          category: overhead,
          amountCents: 2500,
        }).success,
      ).toBe(true);
    }

    // Optional odometer on overhead still enforces valid range
    expect(
      newExpenseSchema.safeParse({
        expenseDate: '2026-12-27',
        category: 'parking_tolls',
        amountCents: 1000,
        odometer: -1,
      }).success,
    ).toBe(false);

    // Live shifts allow starting without odometer and updating it later
    expect(startShiftSchema.safeParse({}).success).toBe(true);
    expect(startShiftSchema.safeParse({ startOdometer: null }).success).toBe(true);
    expect(updateActiveShiftSchema.safeParse({ startOdometer: 42100.5 }).success).toBe(true);
    expect(updateActiveShiftSchema.safeParse({ startOdometer: -5 }).success).toBe(false);

    expect(
      newExpenseSchema.safeParse({
        expenseDate: '2026-12-27',
        category: 'fuel',
        amountCents: 0,
        odometer: 54321,
        fuelGallons: 10,
      }).success,
    ).toBe(false);

    expect(
      newExpenseSchema.safeParse({
        expenseDate: '2026-12-27',
        category: 'groceries',
        amountCents: 1500,
        odometer: 54321,
      }).success,
    ).toBe(false);

    expect(
      newExpenseSchema.safeParse({
        expenseDate: '2026-12-27',
        category: 'non_car',
        amountCents: 1500,
        store: 'x'.repeat(101),
      }).success,
    ).toBe(false);
  });
});

describe('updatePreferencesSchema', () => {
  it('accepts partial valid updates and rejects empty payloads', () => {
    expect(updatePreferencesSchema.safeParse({}).success).toBe(false);
    expect(updatePreferencesSchema.safeParse({ goalEnabled: true }).success).toBe(true);
    expect(
      updatePreferencesSchema.safeParse({ dailyGoalCents: null, goalBasis: 'net' })
        .success,
    ).toBe(true);
    expect(updatePreferencesSchema.safeParse({ dailyGoalCents: -1 }).success).toBe(false);
  });
});

describe('computeSummary', () => {
  it('returns zeroed totals and null dollarsPerMile when there are no shifts', () => {
    const summary = computeSummary([], []);
    expect(summary).toEqual({
      shiftCount: 0,
      expenseCount: 0,
      totalMiles: 0,
      totalDurationMinutes: 0,
      grossCents: 0,
      tipsCents: 0,
      totalIncomeCents: 0,
      expensesCents: 0,
      netCents: 0,
      dollarsPerMile: null,
      dollarsPerHour: null,
      fuel: emptyFuelEconomySummary(),
      platforms: [],
      expenseBreakdown: {
        byCategoryCents: {
          fuel: 0,
          maintenance: 0,
          parking_tolls: 0,
          insurance: 0,
          supplies: 0,
          phone: 0,
          non_car: 0,
          other: 0,
        },
        vehicleExpensesCents: 0,
        nonVehicleExpensesCents: 0,
      },
    });
  });

  it('computes exact integer-cent net and dollarsPerMile across shifts and expenses', () => {
    const shifts: Shift[] = [
      {
        id: 's1',
        userId: 'u1',
        shiftDate: '2026-12-27',
        platform: 'Uber',
        startOdometer: 100,
        endOdometer: 130.5,
        grossCents: 5000,
        tipsCents: 1500,
        stopsCount: null,
        notes: '',
        startedAt: null,
        endedAt: null,
        durationMinutes: null,
        createdAt: '2026-12-27T10:00:00Z',
        updatedAt: '2026-12-27T10:00:00Z',
      },
      {
        id: 's2',
        userId: 'u1',
        shiftDate: '2026-12-27',
        platform: 'DoorDash',
        startOdometer: 200,
        endOdometer: 219.5,
        grossCents: 3500,
        tipsCents: 500,
        stopsCount: null,
        notes: '',
        startedAt: null,
        endedAt: null,
        durationMinutes: null,
        createdAt: '2026-12-27T15:00:00Z',
        updatedAt: '2026-12-27T15:00:00Z',
      },
    ];
    const expenses: Expense[] = [
      {
        id: 'e1',
        userId: 'u1',
        expenseDate: '2026-12-27',
        category: 'fuel',
        amountCents: 2000,
        store: 'Shell',
        location: 'Main St',
        odometer: 5000,
        fuelGallons: 6.25,
        isFullTank: true,
        notes: 'Gas',
        receipt: null,
        createdAt: '2026-12-27T12:00:00Z',
        updatedAt: '2026-12-27T12:00:00Z',
      },
    ];

    const summary = computeSummary(shifts, expenses);
    // totalMiles = 30.5 + 19.5 = 50
    // income = 5000 + 1500 + 3500 + 500 = 10500 cents ($105.00)
    // expenses = 2000 cents ($20.00) -> net = 8500 cents ($85.00) -> $/mi = 1.70
    expect(summary).toEqual({
      shiftCount: 2,
      expenseCount: 1,
      totalMiles: 50,
      totalDurationMinutes: 0,
      grossCents: 8500,
      tipsCents: 2000,
      totalIncomeCents: 10500,
      expensesCents: 2000,
      netCents: 8500,
      dollarsPerMile: 1.7,
      dollarsPerHour: null,
      expenseBreakdown: {
        byCategoryCents: {
          fuel: 2000,
          maintenance: 0,
          parking_tolls: 0,
          insurance: 0,
          supplies: 0,
          phone: 0,
          non_car: 0,
          other: 0,
        },
        vehicleExpensesCents: 2000,
        nonVehicleExpensesCents: 0,
      },
      fuel: {
        fillUpCount: 1,
        fullTankCount: 1,
        partialCount: 0,
        intervalCount: 0,
        trackedMiles: 0,
        totalGallons: 6.25,
        totalFuelCents: 2000,
        avgPricePerGallon: 3.2,
        avgMpg: null,
        fuelCostPerMile: null,
        lastTankMpg: null,
        lastTankCostPerMile: null,
        lastTankDeltaMpg: null,
        pendingPartialCount: 0,
      },
      platforms: [
        {
          platform: 'Uber',
          shiftCount: 1,
          totalMiles: 30.5,
          totalDurationMinutes: 0,
          grossCents: 5000,
          tipsCents: 1500,
          totalIncomeCents: 6500,
          tipRatioPercent: 23.1,
          dollarsPerMile: 2.13,
          dollarsPerHour: null,
        },
        {
          platform: 'DoorDash',
          shiftCount: 1,
          totalMiles: 19.5,
          totalDurationMinutes: 0,
          grossCents: 3500,
          tipsCents: 500,
          totalIncomeCents: 4000,
          tipRatioPercent: 12.5,
          dollarsPerMile: 2.05,
          dollarsPerHour: null,
        },
      ],
    });
  });
});

describe('parseEnvConfig', () => {
  it('normalizes valid APP_ORIGIN and rejects invalid protocols or URLs', () => {
    const cfg = parseEnvConfig({
      APP_ORIGIN: 'https://gigdocket.example.com/',
      COOKIE_SECURE: 'true',
      PORT: '3000',
      DB_PATH: '/data/gigdocket.db',
      LOG_LEVEL: 'info',
      INVITE_BOOTSTRAP_TOKEN: 'boot-secret-1234',
    });

    expect(cfg).toEqual({
      appOrigin: 'https://gigdocket.example.com',
      cookieSecure: true,
      trustProxy: false,
      port: 3000,
      dbPath: '/data/gigdocket.db',
      logLevel: 'info',
      inviteBootstrapToken: 'boot-secret-1234',
    });

    expect(() =>
      parseEnvConfig({ APP_ORIGIN: 'ftp://gigdocket.example.com' }),
    ).toThrow();
    expect(() => parseEnvConfig({ APP_ORIGIN: 'not-a-url' })).toThrow();
  });
});

describe('updateActiveShiftSchema (v1.1.0)', () => {
  it('accepts startOdometer, stopsCount, or stopsDelta and rejects empty or conflicting payloads', () => {
    expect(updateActiveShiftSchema.safeParse({ startOdometer: 1000 }).success).toBe(true);
    expect(updateActiveShiftSchema.safeParse({ stopsCount: 5 }).success).toBe(true);
    expect(updateActiveShiftSchema.safeParse({ stopsCount: null }).success).toBe(true);
    expect(updateActiveShiftSchema.safeParse({ stopsDelta: 1 }).success).toBe(true);
    expect(updateActiveShiftSchema.safeParse({ stopsDelta: -1 }).success).toBe(true);
    expect(updateActiveShiftSchema.safeParse({ startOdometer: 1000, stopsDelta: 1 }).success).toBe(true);

    expect(updateActiveShiftSchema.safeParse({}).success).toBe(false);
    expect(updateActiveShiftSchema.safeParse({ stopsCount: 5, stopsDelta: 1 }).success).toBe(false);
    expect(updateActiveShiftSchema.safeParse({ stopsDelta: 10_001 }).success).toBe(false);
    expect(updateActiveShiftSchema.safeParse({ stopsDelta: 1.5 }).success).toBe(false);
  });
});
