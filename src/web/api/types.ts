import type { Expense, PublicUser, Shift } from '../../core/types.js';

export type {
  ActiveShift,
  ChangePasswordResult,
  CreatedInvite,
  DiagnosticsSnapshot,
  EndShiftInput as EndShiftPayload,
  Expense,
  ExpenseCategory,
  ExpenseCategoryBreakdown,
  ExpenseHistoryPage,
  FuelEconomySummary,
  FuelFillupInterval,
  GoalBasis,
  GoalProgress,
  MonthlyTrendPoint,
  MonthlyTrendsSummary,
  NewExpenseInput as NewExpensePayload,
  NewShiftInput as NewShiftPayload,
  PendingInvite,
  PeriodSummary,
  PlatformBreakdownItem,
  PublicUser,
  ReceiptMetadata,
  Shift,
  ShiftFilteredTotals,
  ShiftHistoryPage,
  ShiftSplit,
  ShiftSplitInput,
  StartShiftInput as StartShiftPayload,
  TaxExportScope,
  TaxYearPreview,
  UpdateActiveShiftInput as UpdateActiveShiftPayload,
  UpdatePreferencesInput,
  UserPreferences,
  WeekStartDay,
} from '../../core/types.js';
export type {
  NewVehicleInput,
  UpdateVehicleInput,
  Vehicle,
} from '../../core/vehicleTypes.js';

/** Response returned by GET /api/auth/status. */
export interface AuthStatus {
  readonly authenticated: boolean;
  readonly needsBootstrap: boolean;
  readonly user: PublicUser | null;
  readonly activeSessionCount?: number;
  readonly authMethod?: 'cookie' | 'bearer' | null;
}

/** Primary bottom-bar navigation tab keys. */
export type TabKey = 'today' | 'shifts' | 'expenses';

/** Options passed to showToast for optional 5s Undo actions. */
export interface ToastPayload {
  readonly message: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
}

/** Target record opened inside the EditEntrySheet bottom sheet. */
export type EditTarget =
  | { readonly kind: 'shift'; readonly shift: Shift }
  | { readonly kind: 'expense'; readonly expense: Expense };
