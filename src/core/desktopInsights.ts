import { isVehicleExpenseCategory } from './categories.js';
import type { Expense, Shift } from './types.js';

/** Canonical weekday order starting Sunday (`0`) through Saturday (`6`). */
export type WeekdayIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** Five human-friendly driving dayparts used for Best Days/Hours analysis. */
export type DaypartKey =
  | 'morning'
  | 'lunch'
  | 'afternoon'
  | 'dinner'
  | 'late_night';

/** Metadata for each daypart column in the Best Days/Hours matrix. */
export interface DaypartMeta {
  readonly key: DaypartKey;
  readonly label: string;
  readonly rangeLabel: string;
}

/** Ordered daypart columns for display. */
export const DAYPARTS: readonly DaypartMeta[] = [
  { key: 'morning', label: 'Morning', rangeLabel: '5a–10:59a' },
  { key: 'lunch', label: 'Lunch', rangeLabel: '11a–1:59p' },
  { key: 'afternoon', label: 'Afternoon', rangeLabel: '2p–4:59p' },
  { key: 'dinner', label: 'Dinner', rangeLabel: '5p–9:59p' },
  { key: 'late_night', label: 'Late', rangeLabel: '10p–4:59a' },
];

/** Short weekday labels indexed by `Date.getDay()` (`0` = Sun .. `6` = Sat). */
export const WEEKDAY_LABELS: readonly string[] = [
  'Sun',
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
];

/** Display row order (`Mon`..`Sun`) for the Best Days/Hours matrix. */
export const WEEKDAY_DISPLAY_ORDER: readonly WeekdayIndex[] = [
  1, 2, 3, 4, 5, 6, 0,
];

/** Aggregated earnings efficiency for one `(weekday, daypart)` cell. */
export interface TimeSlotBucket {
  readonly weekday: WeekdayIndex;
  readonly daypart: DaypartKey;
  readonly shiftCount: number;
  readonly totalDurationMinutes: number;
  readonly totalIncomeCents: number;
  readonly dollarsPerHour: number | null;
  readonly lowSample: boolean;
}

/** Summary output for the Best Days & Hours `$/hr` heatmap. */
export interface BestTimeSlotsSummary {
  readonly cells: readonly TimeSlotBucket[];
  readonly maxDollarsPerHour: number;
  readonly bestSlot: TimeSlotBucket | null;
  readonly timedShiftCount: number;
  readonly untimedShiftCount: number;
}

/** Side-by-side comparison between actual vehicle expenses and IRS standard mileage. */
export interface VehicleCostComparison {
  readonly totalMiles: number;
  readonly irsRateCents: number;
  readonly actualVehicleCostCents: number;
  readonly nonVehicleExpenseCents: number;
  readonly actualCostPerMile: number | null;
  readonly irsRatePerMile: number;
  readonly irsDeductionCents: number;
  readonly deltaCents: number;
  readonly recommendedMethod: 'irs' | 'actual' | 'tie';
  readonly vehicleExpenseCount: number;
}

/** Maps a local hour (`0..23`) into a driving daypart bucket. */
export function hourToDaypart(hour: number): DaypartKey {
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 14) return 'lunch';
  if (hour >= 14 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 22) return 'dinner';
  return 'late_night';
}

interface SlotAccumulator {
  shiftCount: number;
  totalDurationMinutes: number;
  totalIncomeCents: number;
}

/**
 * Computes honest `(gross + tips) / hours` across a `7 × 5` weekday × daypart matrix.
 *
 * Uses each shift's `startedAt` timestamp in local time (so drivers see the actual
 * local hours they drove). Shifts without `startedAt` or positive `durationMinutes`
 * are counted in `untimedShiftCount` rather than distorting hourly rates.
 */
export function computeBestTimeSlots(
  shifts: readonly Shift[],
  minReliableShifts = 2,
): BestTimeSlotsSummary {
  const buckets = new Map<string, SlotAccumulator>();
  let timedShiftCount = 0;
  let untimedShiftCount = 0;

  for (const shift of shifts) {
    if (
      !shift.startedAt ||
      shift.durationMinutes === null ||
      !Number.isFinite(shift.durationMinutes) ||
      shift.durationMinutes <= 0
    ) {
      untimedShiftCount += 1;
      continue;
    }

    const started = new Date(shift.startedAt);
    if (Number.isNaN(started.getTime())) {
      untimedShiftCount += 1;
      continue;
    }

    timedShiftCount += 1;
    const weekday = started.getDay() as WeekdayIndex;
    const daypart = hourToDaypart(started.getHours());
    const key = `${weekday}:${daypart}`;

    const acc = buckets.get(key) ?? {
      shiftCount: 0,
      totalDurationMinutes: 0,
      totalIncomeCents: 0,
    };
    acc.shiftCount += 1;
    acc.totalDurationMinutes += shift.durationMinutes;
    acc.totalIncomeCents += shift.grossCents + shift.tipsCents;
    buckets.set(key, acc);
  }

  const cells: TimeSlotBucket[] = [];
  let maxDollarsPerHour = 0;
  let bestReliable: TimeSlotBucket | null = null;
  let bestAny: TimeSlotBucket | null = null;

  for (const weekday of WEEKDAY_DISPLAY_ORDER) {
    for (const part of DAYPARTS) {
      const key = `${weekday}:${part.key}`;
      const acc = buckets.get(key);
      const shiftCount = acc?.shiftCount ?? 0;
      const totalDurationMinutes = acc?.totalDurationMinutes ?? 0;
      const totalIncomeCents = acc?.totalIncomeCents ?? 0;
      const dollarsPerHour =
        totalDurationMinutes > 0
          ? roundTo(totalIncomeCents / 100 / (totalDurationMinutes / 60), 2)
          : null;
      const lowSample = shiftCount > 0 && shiftCount < minReliableShifts;

      const bucket: TimeSlotBucket = {
        weekday,
        daypart: part.key,
        shiftCount,
        totalDurationMinutes,
        totalIncomeCents,
        dollarsPerHour,
        lowSample,
      };
      cells.push(bucket);

      if (dollarsPerHour !== null) {
        if (dollarsPerHour > maxDollarsPerHour) {
          maxDollarsPerHour = dollarsPerHour;
        }
        if (
          !bestAny ||
          dollarsPerHour > (bestAny.dollarsPerHour ?? -Infinity)
        ) {
          bestAny = bucket;
        }
        if (
          !lowSample &&
          (!bestReliable ||
            dollarsPerHour > (bestReliable.dollarsPerHour ?? -Infinity))
        ) {
          bestReliable = bucket;
        }
      }
    }
  }

  return {
    cells,
    maxDollarsPerHour,
    bestSlot: bestReliable ?? bestAny,
    timedShiftCount,
    untimedShiftCount,
  };
}

/**
 * Compares actual vehicle expenses (`fuel`, `maintenance`, `parking_tolls`, `insurance`)
 * against the IRS standard mileage deduction for the same mileage window.
 *
 * `deltaCents = irsDeductionCents - actualVehicleCostCents` (positive favors IRS standard).
 */
export function computeVehicleCostComparison(
  totalMiles: number,
  expenses: readonly Expense[],
  irsRateCents: number,
): VehicleCostComparison {
  const safeMiles = Number.isFinite(totalMiles) && totalMiles > 0 ? totalMiles : 0;
  const safeRateCents =
    Number.isFinite(irsRateCents) && irsRateCents > 0 ? Math.round(irsRateCents) : 0;

  let actualVehicleCostCents = 0;
  let nonVehicleExpenseCents = 0;
  let vehicleExpenseCount = 0;

  for (const expense of expenses) {
    if (isVehicleExpenseCategory(expense.category)) {
      actualVehicleCostCents += expense.amountCents;
      vehicleExpenseCount += 1;
    } else {
      nonVehicleExpenseCents += expense.amountCents;
    }
  }

  const irsDeductionCents = Math.round(safeMiles * safeRateCents);
  const actualCostPerMile =
    safeMiles > 0 ? roundTo(actualVehicleCostCents / 100 / safeMiles, 2) : null;
  const irsRatePerMile = roundTo(safeRateCents / 100, 2);
  const deltaCents = irsDeductionCents - actualVehicleCostCents;

  let recommendedMethod: 'irs' | 'actual' | 'tie' = 'tie';
  if (deltaCents > 0) recommendedMethod = 'irs';
  else if (deltaCents < 0) recommendedMethod = 'actual';

  return {
    totalMiles: roundTo(safeMiles, 1),
    irsRateCents: safeRateCents,
    actualVehicleCostCents,
    nonVehicleExpenseCents,
    actualCostPerMile,
    irsRatePerMile,
    irsDeductionCents,
    deltaCents,
    recommendedMethod,
    vehicleExpenseCount,
  };
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
