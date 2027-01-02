import { ApiError } from '../api/client.js';

export const IMPORT_FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]):not([hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
export const REVALIDATE_DEBOUNCE_MS = 250;

export interface ImportFieldMeta {
  readonly key: string;
  readonly label: string;
  readonly required?: boolean;
}

export const SHIFT_IMPORT_FIELDS: readonly ImportFieldMeta[] = [
  { key: 'date', label: 'Date', required: true },
  { key: 'platform', label: 'Platform', required: true },
  { key: 'startOdometer', label: 'Start odometer', required: true },
  { key: 'endOdometer', label: 'End odometer', required: true },
  { key: 'gross', label: 'Gross pay', required: true },
  { key: 'tips', label: 'Tips' },
  { key: 'stops', label: 'Stops' },
  { key: 'vehicle', label: 'Vehicle' },
  { key: 'notes', label: 'Notes' },
];

export const EXPENSE_IMPORT_FIELDS: readonly ImportFieldMeta[] = [
  { key: 'date', label: 'Date', required: true },
  { key: 'category', label: 'Category', required: true },
  { key: 'amount', label: 'Amount', required: true },
  { key: 'store', label: 'Store / merchant' },
  { key: 'location', label: 'Location' },
  { key: 'odometer', label: 'Odometer' },
  { key: 'fuelGallons', label: 'Fuel (gallons)' },
  { key: 'isFullTank', label: 'Full tank' },
  { key: 'vehicle', label: 'Vehicle' },
  { key: 'notes', label: 'Notes' },
];

export function readCsvFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Could not read the selected file'));
    reader.readAsText(file);
  });
}

export function importApiMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}
