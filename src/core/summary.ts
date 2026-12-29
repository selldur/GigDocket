import { isVehicleExpenseCategory } from './categories.js';
import { computeFuelEconomy } from './fuel.js';
import { computePlatformBreakdown } from './insights.js';
import type {
  Expense,
  ExpenseCategory,
  ExpenseCategoryBreakdown,
  PeriodSummary,
  Shift,
} from './types.js';

/**
 * Computes mileage, duration, gross/tips/expense totals, net cents, $/mile, and $/hr.
 * Returns `dollarsPerMile: null` when `totalMiles <= 0`, and `dollarsPerHour: null`
 * when `totalDurationMinutes <= 0`.
 */
export function computeSummary(
  shifts: readonly Shift[],
  expenses: readonly Expense[],
  fuelAnchorExpenses: readonly Expense[] = [],
): PeriodSummary {
  let rawMiles = 0;
  let grossCents = 0;
  let tipsCents = 0;
  let totalDurationMinutes = 0;
  let timedEarningsCents = 0;

  for (const shift of shifts) {
    const miles = shift.endOdometer - shift.startOdometer;
    if (miles > 0) {
      rawMiles += miles;
    }
    grossCents += shift.grossCents;
    tipsCents += shift.tipsCents;
    if (shift.durationMinutes !== null && shift.durationMinutes >= 0) {
      totalDurationMinutes += shift.durationMinutes;
      timedEarningsCents += shift.grossCents + shift.tipsCents;
    }
  }

  let expensesCents = 0;
  let vehicleExpensesCents = 0;
  let nonVehicleExpensesCents = 0;
  const byCategoryCents: Record<ExpenseCategory, number> = {
    fuel: 0,
    maintenance: 0,
    parking_tolls: 0,
    insurance: 0,
    supplies: 0,
    phone: 0,
    non_car: 0,
    other: 0,
  };
  for (const expense of expenses) {
    expensesCents += expense.amountCents;
    byCategoryCents[expense.category] += expense.amountCents;
    if (isVehicleExpenseCategory(expense.category)) {
      vehicleExpensesCents += expense.amountCents;
    } else {
      nonVehicleExpensesCents += expense.amountCents;
    }
  }
  const expenseBreakdown: ExpenseCategoryBreakdown = {
    byCategoryCents,
    vehicleExpensesCents,
    nonVehicleExpensesCents,
  };

  const totalMiles = Math.round(rawMiles * 100) / 100;
  const totalIncomeCents = grossCents + tipsCents;
  const netCents = totalIncomeCents - expensesCents;
  const dollarsPerMile =
    totalMiles > 0
      ? Math.round((netCents / 100 / totalMiles) * 100) / 100
      : null;
  const dollarsPerHour =
    totalDurationMinutes > 0
      ? Math.round(
          (timedEarningsCents / 100 / (totalDurationMinutes / 60)) * 100,
        ) / 100
      : null;

  return {
    shiftCount: shifts.length,
    expenseCount: expenses.length,
    totalMiles,
    totalDurationMinutes,
    grossCents,
    tipsCents,
    totalIncomeCents,
    expensesCents,
    netCents,
    dollarsPerMile,
    dollarsPerHour,
    fuel: computeFuelEconomy(expenses, fuelAnchorExpenses).summary,
    platforms: computePlatformBreakdown(shifts),
    expenseBreakdown,
  };
}
