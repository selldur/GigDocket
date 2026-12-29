import { computeFuelEconomy } from './fuel.js';
import type {
  Expense,
  MonthlyTrendPoint,
  MonthlyTrendsSummary,
  PlatformBreakdownItem,
  Shift,
} from './types.js';

interface PlatformAccumulator {
  platform: string;
  latestDate: string;
  latestCreatedAt: string;
  latestId: string;
  shiftCount: number;
  rawMiles: number;
  totalDurationMinutes: number;
  timedIncomeCents: number;
  grossCents: number;
  tipsCents: number;
}

interface MonthAccumulator {
  shiftCount: number;
  expenseCount: number;
  rawMiles: number;
  totalDurationMinutes: number;
  timedIncomeCents: number;
  grossCents: number;
  tipsCents: number;
  expensesCents: number;
  fuelFillUpCount: number;
  fuelIntervalCount: number;
  trackedFuelMilesRaw: number;
  intervalGallonsRaw: number;
  intervalFuelCents: number;
  pricedGallonsRaw: number;
  pricedFuelCents: number;
}

/**
 * Aggregates shifts by platform (case-insensitive trimmed key), preserving the
 * display casing from the most recently logged shift.
 *
 * When a shift has multi-app `splits`, each leg is credited to its own platform
 * with mileage and duration weighted proportionally by leg income share (or equal
 * share when total shift pay is `$0`).
 *
 * Rates (`dollarsPerMile`, `dollarsPerHour`) represent honest `Gross + Tips`.
 */
export function computePlatformBreakdown(
  shifts: readonly Shift[],
): PlatformBreakdownItem[] {
  const buckets = new Map<string, PlatformAccumulator>();

  const creditLeg = (
    shift: Shift,
    platformName: string,
    grossCents: number,
    tipsCents: number,
    legMiles: number,
    legDurationMinutes: number,
    countShift: boolean,
  ) => {
    const trimmed = platformName.trim();
    if (trimmed.length === 0) return;

    const key = trimmed.toLowerCase();
    const existing = buckets.get(key);
    const incomeCents = grossCents + tipsCents;
    const hasDuration =
      shift.durationMinutes !== null && shift.durationMinutes >= 0;

    if (!existing) {
      buckets.set(key, {
        platform: trimmed,
        latestDate: shift.shiftDate,
        latestCreatedAt: shift.createdAt,
        latestId: shift.id,
        shiftCount: countShift ? 1 : 0,
        rawMiles: legMiles,
        totalDurationMinutes: hasDuration ? legDurationMinutes : 0,
        timedIncomeCents: hasDuration ? incomeCents : 0,
        grossCents,
        tipsCents,
      });
      return;
    }

    if (
      isMoreRecentShift(
        shift.shiftDate,
        shift.createdAt,
        shift.id,
        existing.latestDate,
        existing.latestCreatedAt,
        existing.latestId,
      )
    ) {
      existing.platform = trimmed;
      existing.latestDate = shift.shiftDate;
      existing.latestCreatedAt = shift.createdAt;
      existing.latestId = shift.id;
    }

    if (countShift) existing.shiftCount += 1;
    existing.rawMiles += legMiles;
    existing.grossCents += grossCents;
    existing.tipsCents += tipsCents;
    if (hasDuration) {
      existing.totalDurationMinutes += legDurationMinutes;
      existing.timedIncomeCents += incomeCents;
    }
  };

  for (const shift of shifts) {
    const miles = shift.endOdometer - shift.startOdometer;
    const positiveMiles = miles > 0 ? miles : 0;
    const durationMinutes =
      shift.durationMinutes !== null && shift.durationMinutes >= 0
        ? shift.durationMinutes
        : 0;

    if (shift.splits && shift.splits.length > 0) {
      const totalSplitIncome = shift.splits.reduce(
        (sum, leg) => sum + leg.grossCents + leg.tipsCents,
        0,
      );
      const seenInShift = new Set<string>();
      for (const leg of shift.splits) {
        const legIncome = leg.grossCents + leg.tipsCents;
        const weight =
          totalSplitIncome > 0
            ? legIncome / totalSplitIncome
            : 1 / shift.splits.length;
        const key = leg.platform.trim().toLowerCase();
        const isFirstForPlatform = key.length > 0 && !seenInShift.has(key);
        if (isFirstForPlatform) seenInShift.add(key);

        creditLeg(
          shift,
          leg.platform,
          leg.grossCents,
          leg.tipsCents,
          positiveMiles * weight,
          durationMinutes * weight,
          isFirstForPlatform,
        );
      }
      continue;
    }

    creditLeg(
      shift,
      shift.platform,
      shift.grossCents,
      shift.tipsCents,
      positiveMiles,
      durationMinutes,
      true,
    );
  }

  const items: PlatformBreakdownItem[] = [];
  for (const acc of buckets.values()) {
    const totalMiles = roundTo(acc.rawMiles, 2);
    const totalIncomeCents = acc.grossCents + acc.tipsCents;
    const tipRatioPercent =
      totalIncomeCents > 0
        ? roundTo((acc.tipsCents / totalIncomeCents) * 100, 1)
        : null;
    const dollarsPerMile =
      totalMiles > 0 ? roundTo(totalIncomeCents / 100 / totalMiles, 2) : null;
    const dollarsPerHour =
      acc.totalDurationMinutes > 0
        ? roundTo(
            acc.timedIncomeCents / 100 / (acc.totalDurationMinutes / 60),
            2,
          )
        : null;

    items.push({
      platform: acc.platform,
      shiftCount: acc.shiftCount,
      totalMiles,
      totalDurationMinutes: acc.totalDurationMinutes,
      grossCents: acc.grossCents,
      tipsCents: acc.tipsCents,
      totalIncomeCents,
      tipRatioPercent,
      dollarsPerMile,
      dollarsPerHour,
    });
  }

  items.sort(
    (a, b) =>
      b.totalIncomeCents - a.totalIncomeCents ||
      b.shiftCount - a.shiftCount ||
      a.platform.localeCompare(b.platform),
  );

  return items;
}

/**
 * Computes chronological monthly trend points for earnings, mileage, net, and
 * fuel economy.
 *
 * Runs `computeFuelEconomy()` once across the full expense window so partial
 * and full-tank fill-ups bridge across month boundaries cleanly, attributing
 * each completed tank interval to the closing full-tank expense's `YYYY-MM`.
 */
export function computeMonthlyTrends(
  shifts: readonly Shift[],
  expenses: readonly Expense[],
  anchorExpenses: readonly Expense[] = [],
  maxMonths = 12,
): MonthlyTrendsSummary {
  const { intervalsByExpenseId } = computeFuelEconomy(expenses, anchorExpenses);
  const buckets = new Map<string, MonthAccumulator>();

  for (const shift of shifts) {
    const month = shift.shiftDate.slice(0, 7);
    if (month.length !== 7) continue;

    const bucket = getOrCreateMonth(buckets, month);
    const miles = shift.endOdometer - shift.startOdometer;
    bucket.shiftCount += 1;
    if (miles > 0) {
      bucket.rawMiles += miles;
    }
    bucket.grossCents += shift.grossCents;
    bucket.tipsCents += shift.tipsCents;
    if (shift.durationMinutes !== null && shift.durationMinutes >= 0) {
      bucket.totalDurationMinutes += shift.durationMinutes;
      bucket.timedIncomeCents += shift.grossCents + shift.tipsCents;
    }
  }

  for (const expense of expenses) {
    const month = expense.expenseDate.slice(0, 7);
    if (month.length !== 7) continue;

    const bucket = getOrCreateMonth(buckets, month);
    bucket.expenseCount += 1;
    bucket.expensesCents += expense.amountCents;

    if (expense.category !== 'fuel') {
      continue;
    }

    bucket.fuelFillUpCount += 1;
    if (
      expense.fuelGallons !== null &&
      Number.isFinite(expense.fuelGallons) &&
      expense.fuelGallons > 0
    ) {
      bucket.pricedGallonsRaw += expense.fuelGallons;
      bucket.pricedFuelCents += expense.amountCents;
    }

    const interval = intervalsByExpenseId.get(expense.id);
    if (interval) {
      bucket.fuelIntervalCount += 1;
      bucket.trackedFuelMilesRaw += interval.miles;
      bucket.intervalGallonsRaw += interval.gallons;
      bucket.intervalFuelCents += interval.costCents;
    }
  }

  const safeLimit = Math.max(1, Math.floor(maxMonths));
  const sortedKeys = Array.from(buckets.keys()).sort((a, b) =>
    a.localeCompare(b),
  );
  const windowedKeys =
    sortedKeys.length > safeLimit
      ? sortedKeys.slice(sortedKeys.length - safeLimit)
      : sortedKeys;

  const months: MonthlyTrendPoint[] = [];
  for (const month of windowedKeys) {
    const bucket = buckets.get(month);
    if (!bucket) continue;

    const totalMiles = roundTo(bucket.rawMiles, 2);
    const totalIncomeCents = bucket.grossCents + bucket.tipsCents;
    const netCents = totalIncomeCents - bucket.expensesCents;
    const dollarsPerMile =
      totalMiles > 0 ? roundTo(netCents / 100 / totalMiles, 2) : null;
    const dollarsPerHour =
      bucket.totalDurationMinutes > 0
        ? roundTo(
            bucket.timedIncomeCents / 100 / (bucket.totalDurationMinutes / 60),
            2,
          )
        : null;
    const avgMpg =
      bucket.fuelIntervalCount > 0 && bucket.intervalGallonsRaw > 0
        ? roundTo(bucket.trackedFuelMilesRaw / bucket.intervalGallonsRaw, 1)
        : null;
    const fuelCostPerMile =
      bucket.fuelIntervalCount > 0 && bucket.trackedFuelMilesRaw > 0
        ? roundTo(bucket.intervalFuelCents / 100 / bucket.trackedFuelMilesRaw, 3)
        : null;
    const avgPricePerGallon =
      bucket.pricedGallonsRaw > 0
        ? roundTo(bucket.pricedFuelCents / 100 / bucket.pricedGallonsRaw, 2)
        : null;

    months.push({
      month,
      shiftCount: bucket.shiftCount,
      expenseCount: bucket.expenseCount,
      totalMiles,
      totalDurationMinutes: bucket.totalDurationMinutes,
      grossCents: bucket.grossCents,
      tipsCents: bucket.tipsCents,
      expensesCents: bucket.expensesCents,
      netCents,
      dollarsPerMile,
      dollarsPerHour,
      avgMpg,
      fuelCostPerMile,
      avgPricePerGallon,
      fuelFillUpCount: bucket.fuelFillUpCount,
      fuelIntervalCount: bucket.fuelIntervalCount,
    });
  }

  return {
    months,
    hasMultipleMonths: months.length >= 2,
  };
}

function getOrCreateMonth(
  buckets: Map<string, MonthAccumulator>,
  month: string,
): MonthAccumulator {
  const existing = buckets.get(month);
  if (existing) {
    return existing;
  }
  const created: MonthAccumulator = {
    shiftCount: 0,
    expenseCount: 0,
    rawMiles: 0,
    totalDurationMinutes: 0,
    timedIncomeCents: 0,
    grossCents: 0,
    tipsCents: 0,
    expensesCents: 0,
    fuelFillUpCount: 0,
    fuelIntervalCount: 0,
    trackedFuelMilesRaw: 0,
    intervalGallonsRaw: 0,
    intervalFuelCents: 0,
    pricedGallonsRaw: 0,
    pricedFuelCents: 0,
  };
  buckets.set(month, created);
  return created;
}

function isMoreRecentShift(
  dateA: string,
  createdAtA: string,
  idA: string,
  dateB: string,
  createdAtB: string,
  idB: string,
): boolean {
  const dateCmp = dateA.localeCompare(dateB);
  if (dateCmp !== 0) return dateCmp > 0;
  const createdCmp = createdAtA.localeCompare(createdAtB);
  if (createdCmp !== 0) return createdCmp > 0;
  return idA.localeCompare(idB) > 0;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
