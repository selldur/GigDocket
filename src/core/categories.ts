import type { ExpenseCategory } from './types.js';

/** Vehicle-mileage categories where an odometer reading is required. */
export const ODOMETER_REQUIRED_CATEGORIES: readonly ExpenseCategory[] = [
  'fuel',
  'maintenance',
];

/** Expense categories grouped under Vehicle Expenses for Schedule C tax summaries. */
export const VEHICLE_EXPENSE_CATEGORIES: readonly ExpenseCategory[] = [
  'fuel',
  'maintenance',
  'parking_tolls',
  'insurance',
];

/** Stable Schedule C reporting order for tax summary CSV category subtotals. */
export const SCHEDULE_C_CATEGORY_ORDER: readonly ExpenseCategory[] = [
  'fuel',
  'maintenance',
  'parking_tolls',
  'insurance',
  'supplies',
  'phone',
  'non_car',
  'other',
];

const VEHICLE_EXPENSE_SET = new Set<ExpenseCategory>(VEHICLE_EXPENSE_CATEGORIES);

/** Returns true when `category` requires an odometer reading (`fuel`, `maintenance`). */
export function isOdometerRequiredCategory(category: ExpenseCategory): boolean {
  return category === 'fuel' || category === 'maintenance';
}

/** Returns true when `category` belongs to Vehicle Expenses (`fuel`, `maintenance`, `parking_tolls`, `insurance`). */
export function isVehicleExpenseCategory(category: ExpenseCategory): boolean {
  return VEHICLE_EXPENSE_SET.has(category);
}
