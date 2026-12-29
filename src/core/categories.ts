import type { ExpenseCategory } from './types.js';

/** Vehicle-mileage categories where an odometer reading is required. */
export const ODOMETER_REQUIRED_CATEGORIES: readonly ExpenseCategory[] = [
  'fuel',
  'maintenance',
];

/** Returns true when `category` requires an odometer reading (`fuel`, `maintenance`). */
export function isOdometerRequiredCategory(category: ExpenseCategory): boolean {
  return category === 'fuel' || category === 'maintenance';
}
