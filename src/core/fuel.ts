import type {
  Expense,
  FuelEconomySummary,
  FuelFillupInterval,
} from './types.js';

/** Result of computing period fuel economy metrics and per-fill-up intervals. */
export interface FuelEconomyResult {
  readonly summary: FuelEconomySummary;
  readonly intervalsByExpenseId: ReadonlyMap<string, FuelFillupInterval>;
}

interface ValidFuelRow {
  readonly expense: Expense;
  readonly odometer: number;
  readonly fuelGallons: number;
  readonly isFullTank: boolean;
}

const DEFAULT_VEHICLE_KEY = '__default__';

/** Returns a zeroed FuelEconomySummary with all derived metrics set to null. */
export function emptyFuelEconomySummary(): FuelEconomySummary {
  return {
    fillUpCount: 0,
    fullTankCount: 0,
    partialCount: 0,
    intervalCount: 0,
    trackedMiles: 0,
    totalGallons: 0,
    totalFuelCents: 0,
    avgPricePerGallon: null,
    avgMpg: null,
    fuelCostPerMile: null,
    lastTankMpg: null,
    lastTankCostPerMile: null,
    lastTankDeltaMpg: null,
    pendingPartialCount: 0,
  };
}

/**
 * Computes fuel efficiency (MPG), fuel cost per mile, average price per gallon,
 * and per-tank intervals from `fuel` expenses.
 *
 * Odometer/partial chains are isolated per `vehicleId` (treating null/undefined
 * as `'__default__'`), so interleaved fill-ups across multiple vehicles never
 * corrupt each other's MPG intervals.
 *
 * `anchorExpenses` (optional) primes each vehicle's prior full-tank odometer and
 * subsequent partial fill-ups before the selected period without inflating
 * period fill-up counts, gallons, or spend.
 */
export function computeFuelEconomy(
  expenses: readonly Expense[],
  anchorExpenses: readonly Expense[] = [],
): FuelEconomyResult {
  const periodFuelRows = expenses.filter((e) => e.category === 'fuel');
  if (periodFuelRows.length === 0) {
    return {
      summary: emptyFuelEconomySummary(),
      intervalsByExpenseId: new Map(),
    };
  }

  let fullTankCount = 0;
  let partialCount = 0;
  let totalFuelCents = 0;
  let totalGallonsRaw = 0;
  let pricedGallonsRaw = 0;
  let pricedCents = 0;

  for (const row of periodFuelRows) {
    if (row.isFullTank === false) {
      partialCount += 1;
    } else {
      fullTankCount += 1;
    }
    totalFuelCents += row.amountCents;
    if (
      row.fuelGallons !== null &&
      Number.isFinite(row.fuelGallons) &&
      row.fuelGallons > 0
    ) {
      totalGallonsRaw += row.fuelGallons;
      pricedGallonsRaw += row.fuelGallons;
      pricedCents += row.amountCents;
    }
  }

  const periodFuelIds = new Set(periodFuelRows.map((row) => row.id));
  const uniqueAnchors = anchorExpenses.filter(
    (row) => row.category === 'fuel' && !periodFuelIds.has(row.id),
  );

  const anchorsByVehicle = groupByVehicle(extractAndSortValidFuelRows(uniqueAnchors));
  const periodByVehicle = groupByVehicle(extractAndSortValidFuelRows(periodFuelRows));

  const intervalsByExpenseId = new Map<string, FuelFillupInterval>();
  let intervalCount = 0;
  let trackedMilesRaw = 0;
  let intervalGallonsRaw = 0;
  let intervalCostCents = 0;
  let pendingPartialCount = 0;
  let latestIntervalRow: ValidFuelRow | null = null;
  let latestInterval: FuelFillupInterval | null = null;

  for (const [vehicleKey, vehiclePeriod] of periodByVehicle) {
    const vehicleAnchors = anchorsByVehicle.get(vehicleKey) ?? [];
    let anchorOdo: number | null = null;
    let lastSeenOdo: number | null = null;
    let pendingGallons = 0;
    let pendingCents = 0;
    let vehiclePendingPartials = 0;

    for (const row of vehicleAnchors) {
      if (row.isFullTank) {
        anchorOdo = row.odometer;
        lastSeenOdo = row.odometer;
        pendingGallons = 0;
        pendingCents = 0;
        vehiclePendingPartials = 0;
      } else if (anchorOdo !== null && lastSeenOdo !== null) {
        // Allow same-odometer partial top-offs (e.g. split pump receipts) to merge cleanly.
        if (row.odometer >= lastSeenOdo) {
          pendingGallons += row.fuelGallons;
          pendingCents += row.expense.amountCents;
          vehiclePendingPartials += 1;
          lastSeenOdo = row.odometer;
        } else {
          anchorOdo = null;
          lastSeenOdo = null;
          pendingGallons = 0;
          pendingCents = 0;
          vehiclePendingPartials = 0;
        }
      }
    }

    for (const row of vehiclePeriod) {
      if (!row.isFullTank) {
        if (anchorOdo !== null && lastSeenOdo !== null) {
          // Allow same-odometer partial top-offs (e.g. split pump receipts) to merge cleanly.
          if (row.odometer >= lastSeenOdo) {
            pendingGallons += row.fuelGallons;
            pendingCents += row.expense.amountCents;
            vehiclePendingPartials += 1;
            lastSeenOdo = row.odometer;
          } else {
            anchorOdo = null;
            lastSeenOdo = null;
            pendingGallons = 0;
            pendingCents = 0;
            vehiclePendingPartials = 0;
          }
        }
        continue;
      }

      if (anchorOdo !== null && row.odometer > anchorOdo) {
        const miles = roundTo(row.odometer - anchorOdo, 2);
        const gallons = roundTo(pendingGallons + row.fuelGallons, 3);
        const costCents = pendingCents + row.expense.amountCents;
        const mpg = roundTo(miles / gallons, 1);
        const costPerMile = roundTo(costCents / 100 / miles, 3);

        const interval: FuelFillupInterval = {
          expenseId: row.expense.id,
          miles,
          gallons,
          costCents,
          mpg,
          costPerMile,
          mergedPartialCount: vehiclePendingPartials,
        };

        intervalsByExpenseId.set(row.expense.id, interval);
        intervalCount += 1;
        trackedMilesRaw += miles;
        intervalGallonsRaw += gallons;
        intervalCostCents += costCents;

        if (!latestIntervalRow || compareFuelRows(row, latestIntervalRow) > 0) {
          latestIntervalRow = row;
          latestInterval = interval;
        }
      }

      anchorOdo = row.odometer;
      lastSeenOdo = row.odometer;
      pendingGallons = 0;
      pendingCents = 0;
      vehiclePendingPartials = 0;
    }

    pendingPartialCount += vehiclePendingPartials;
  }

  const lastTankMpg = latestInterval ? latestInterval.mpg : null;
  const lastTankCostPerMile = latestInterval ? latestInterval.costPerMile : null;
  const trackedMiles = roundTo(trackedMilesRaw, 2);
  const totalGallons = roundTo(totalGallonsRaw, 3);
  const avgPricePerGallon =
    pricedGallonsRaw > 0
      ? roundTo(pricedCents / 100 / pricedGallonsRaw, 2)
      : null;
  const avgMpg =
    intervalCount > 0 && intervalGallonsRaw > 0
      ? roundTo(trackedMilesRaw / intervalGallonsRaw, 1)
      : null;
  const fuelCostPerMile =
    intervalCount > 0 && trackedMilesRaw > 0
      ? roundTo(intervalCostCents / 100 / trackedMilesRaw, 3)
      : null;
  const lastTankDeltaMpg =
    intervalCount >= 2 && lastTankMpg !== null && avgMpg !== null
      ? roundTo(lastTankMpg - avgMpg, 1)
      : null;

  return {
    summary: {
      fillUpCount: periodFuelRows.length,
      fullTankCount,
      partialCount,
      intervalCount,
      trackedMiles,
      totalGallons,
      totalFuelCents,
      avgPricePerGallon,
      avgMpg,
      fuelCostPerMile,
      lastTankMpg,
      lastTankCostPerMile,
      lastTankDeltaMpg,
      pendingPartialCount,
    },
    intervalsByExpenseId,
  };
}

function groupByVehicle(
  rows: readonly ValidFuelRow[],
): Map<string, ValidFuelRow[]> {
  const groups = new Map<string, ValidFuelRow[]>();
  for (const row of rows) {
    const key = row.expense.vehicleId ?? DEFAULT_VEHICLE_KEY;
    const bucket = groups.get(key);
    if (bucket) {
      bucket.push(row);
    } else {
      groups.set(key, [row]);
    }
  }
  return groups;
}

function extractAndSortValidFuelRows(
  expenses: readonly Expense[],
): ValidFuelRow[] {
  const valid: ValidFuelRow[] = [];
  for (const expense of expenses) {
    if (
      expense.category === 'fuel' &&
      expense.odometer !== null &&
      Number.isFinite(expense.odometer) &&
      expense.fuelGallons !== null &&
      Number.isFinite(expense.fuelGallons) &&
      expense.fuelGallons > 0
    ) {
      valid.push({
        expense,
        odometer: expense.odometer,
        fuelGallons: expense.fuelGallons,
        isFullTank: expense.isFullTank !== false,
      });
    }
  }

  valid.sort(compareFuelRows);
  return valid;
}

function compareFuelRows(a: ValidFuelRow, b: ValidFuelRow): number {
  return (
    a.expense.expenseDate.localeCompare(b.expense.expenseDate) ||
    a.odometer - b.odometer ||
    a.expense.createdAt.localeCompare(b.expense.createdAt) ||
    a.expense.id.localeCompare(b.expense.id)
  );
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
