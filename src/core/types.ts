/** Canonical cookie name used for server-side HiveDocket sessions. */
export const SESSION_COOKIE_NAME = 'hivedocket_session';

/** Legacy cookie name accepted during seamless GigDocket → HiveDocket upgrades. */
export const LEGACY_SESSION_COOKIE_NAME = 'gigdocket_session';

/** Role assigned to an invite-only HiveDocket account. */
export type UserRole = 'admin' | 'member';

/** Public-safe user projection with passwordHash stripped. */
export interface PublicUser {
  readonly id: string;
  readonly username: string;
  readonly role: UserRole;
  readonly createdAt: string;
}

/** Returned once to an admin when creating a single-use invite. */
export interface CreatedInvite {
  readonly id: string;
  readonly token: string;
  readonly createdBy: string;
  readonly expiresAt: string;
  readonly createdAt: string;
}

/** Public-safe metadata for an unused, non-expired invite (raw token is never stored). */
export interface PendingInvite {
  readonly id: string;
  readonly createdBy: string;
  readonly createdByUsername: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

/** Result returned after updating a user's password. */
export interface ChangePasswordResult {
  readonly revokedOtherSessions: number;
}

/** Persisted server-side session record (token is stored SHA-256 hashed). */
export interface SessionRecord {
  readonly idHash: string;
  readonly userId: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly lastSeenAt: string;
}

/** Verified session paired with its public user record. */
export interface AuthenticatedSession {
  readonly session: SessionRecord;
  readonly user: PublicUser;
}

/** Allowed expense categories for gig driver bookkeeping. */
export type ExpenseCategory =
  | 'fuel'
  | 'maintenance'
  | 'parking_tolls'
  | 'supplies'
  | 'phone'
  | 'insurance'
  | 'non_car'
  | 'other';

/** Individual platform pay leg attached to a multi-app shift. */
export interface ShiftSplit {
  readonly id: string;
  readonly platform: string;
  readonly grossCents: number;
  readonly tipsCents: number;
  readonly sortOrder: number;
}

/** Validated input for a single platform pay leg on a multi-app shift. */
export interface ShiftSplitInput {
  readonly platform: string;
  readonly grossCents: number;
  readonly tipsCents?: number;
}

/** Persisted shift record with integer-cent money fields. */
export interface Shift {
  readonly id: string;
  readonly userId: string;
  readonly shiftDate: string;
  readonly platform: string;
  readonly startOdometer: number;
  readonly endOdometer: number;
  readonly grossCents: number;
  readonly tipsCents: number;
  readonly stopsCount: number | null;
  readonly splits?: readonly ShiftSplit[];
  readonly vehicleId?: string | null;
  readonly notes: string;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  readonly durationMinutes: number | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Optional filters and pagination parameters for listing shifts. */
export interface ShiftListFilter {
  readonly fromDate?: string;
  readonly toDate?: string;
  readonly platform?: string;
  readonly vehicleId?: string | null;
  readonly query?: string;
  readonly limit?: number;
  readonly offset?: number;
}

/** Optional filters and pagination parameters for listing expenses. */
export interface ExpenseListFilter {
  readonly fromDate?: string;
  readonly toDate?: string;
  readonly category?: ExpenseCategory;
  readonly vehicleId?: string | null;
  readonly query?: string;
  readonly limit?: number;
  readonly offset?: number;
}

/** Aggregated totals across all shifts matching the current filter. */
export interface ShiftFilteredTotals {
  readonly totalIncomeCents: number;
  readonly totalMiles: number;
}

/** Aggregated totals across all expenses matching the current filter. */
export interface ExpenseFilteredTotals {
  readonly totalAmountCents: number;
}

/** Paginated shift history response with matching totals and platform options. */
export interface ShiftHistoryPage {
  readonly shifts: Shift[];
  readonly totalCount: number;
  readonly hasMore: boolean;
  readonly nextOffset: number | null;
  readonly filteredTotals: ShiftFilteredTotals;
  readonly availablePlatforms: string[];
}

/** Paginated expense history response with matching totals. */
export interface ExpenseHistoryPage {
  readonly expenses: Expense[];
  readonly totalCount: number;
  readonly hasMore: boolean;
  readonly nextOffset: number | null;
  readonly filteredTotals: ExpenseFilteredTotals;
  readonly fuelAnchorExpenses?: readonly Expense[];
}

/** Validated input for creating a new shift. */
export interface NewShiftInput {
  readonly shiftDate: string;
  readonly platform: string;
  readonly startOdometer: number;
  readonly endOdometer: number;
  readonly grossCents: number;
  readonly tipsCents?: number;
  readonly stopsCount?: number | null;
  readonly splits?: readonly ShiftSplitInput[];
  readonly vehicleId?: string | null;
  readonly notes?: string;
  readonly startedAt?: string;
  readonly endedAt?: string;
}

/** Persisted in-progress shift stored in SQLite until ended or cancelled. */
export interface ActiveShift {
  readonly id: string;
  readonly userId: string;
  readonly startOdometer: number | null;
  readonly stopsCount: number | null;
  readonly vehicleId?: string | null;
  readonly startedAt: string;
  readonly notes: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Validated input for starting a live shift. */
export interface StartShiftInput {
  readonly startOdometer?: number | null;
  readonly stopsCount?: number | null;
  readonly vehicleId?: string | null;
  readonly startedAt?: string;
  readonly notes?: string;
}

/** Validated input for updating an active live shift's start odometer and/or stops count. */
export interface UpdateActiveShiftInput {
  readonly startOdometer?: number;
  readonly stopsCount?: number | null;
  readonly stopsDelta?: number;
}

/** Validated input for ending an active shift and finalizing it into shifts. */
export interface EndShiftInput {
  readonly endOdometer: number;
  readonly platform: string;
  readonly grossCents: number;
  readonly tipsCents?: number;
  readonly stopsCount?: number | null;
  readonly splits?: readonly ShiftSplitInput[];
  readonly vehicleId?: string | null;
  readonly notes?: string;
  readonly endedAt?: string;
  readonly shiftDate?: string;
  readonly startOdometer?: number;
}

/** Supported MIME types for uploaded expense receipt images. */
export type ReceiptMimeType = 'image/jpeg' | 'image/png' | 'image/webp';

/** File extension mapped from validated receipt image magic bytes. */
export type ReceiptFileExt = 'jpg' | 'png' | 'webp';

/** Public-safe receipt metadata attached to an expense. */
export interface ReceiptMetadata {
  readonly id: string;
  readonly mimeType: ReceiptMimeType;
  readonly sizeBytes: number;
  readonly createdAt: string;
}

/** Internal receipt record including on-disk storage key. */
export interface ReceiptRecord extends ReceiptMetadata {
  readonly expenseId: string;
  readonly userId: string;
  readonly storageKey: string;
}

/** Persisted expense record with integer-cent amount. */
export interface Expense {
  readonly id: string;
  readonly userId: string;
  readonly expenseDate: string;
  readonly category: ExpenseCategory;
  readonly amountCents: number;
  readonly store: string;
  readonly location: string;
  readonly odometer: number | null;
  readonly fuelGallons: number | null;
  readonly isFullTank: boolean | null;
  readonly vehicleId?: string | null;
  readonly notes: string;
  readonly receipt: ReceiptMetadata | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Validated input for creating a new expense. */
export interface NewExpenseInput {
  readonly expenseDate: string;
  readonly category: ExpenseCategory;
  readonly amountCents: number;
  readonly store?: string;
  readonly location?: string;
  readonly odometer?: number | null;
  readonly fuelGallons?: number | null;
  readonly isFullTank?: boolean | null;
  readonly vehicleId?: string | null;
  readonly notes?: string;
}

/** Tax export year scope: a specific 4-digit calendar year or `'all'`. */
export type TaxExportScope = number | 'all';

/** Expense record paired with its internal receipt storage key for server-side exports. */
export interface ExpenseWithReceiptStorage extends Expense {
  readonly receiptStorageKey: string | null;
}

/** Aggregated preview returned for a selected tax-year export scope. */
export interface TaxYearPreview {
  readonly year: TaxExportScope;
  readonly availableYears: readonly number[];
  readonly summary: PeriodSummary;
  readonly receiptCount: number;
  readonly receiptTotalBytes: number;
}

/** Per-fill-up fuel economy interval computed between consecutive full-tank fill-ups. */
export interface FuelFillupInterval {
  readonly expenseId: string;
  readonly miles: number;
  readonly gallons: number;
  readonly costCents: number;
  readonly mpg: number;
  readonly costPerMile: number;
  readonly mergedPartialCount: number;
}

/** Aggregated fuel efficiency and cost-per-mile metrics for a period. */
export interface FuelEconomySummary {
  readonly fillUpCount: number;
  readonly fullTankCount: number;
  readonly partialCount: number;
  readonly intervalCount: number;
  readonly trackedMiles: number;
  readonly totalGallons: number;
  readonly totalFuelCents: number;
  readonly avgPricePerGallon: number | null;
  readonly avgMpg: number | null;
  readonly fuelCostPerMile: number | null;
  readonly lastTankMpg: number | null;
  readonly lastTankCostPerMile: number | null;
  readonly lastTankDeltaMpg: number | null;
  readonly pendingPartialCount: number;
}

/** Per-platform earnings, mileage, duration, and rate breakdown for a period. */
export interface PlatformBreakdownItem {
  readonly platform: string;
  readonly shiftCount: number;
  readonly totalMiles: number;
  readonly totalDurationMinutes: number;
  readonly grossCents: number;
  readonly tipsCents: number;
  readonly totalIncomeCents: number;
  readonly tipRatioPercent: number | null;
  readonly dollarsPerMile: number | null;
  readonly dollarsPerHour: number | null;
}

/** Aggregated monthly earnings, mileage, and fuel efficiency data point. */
export interface MonthlyTrendPoint {
  readonly month: string;
  readonly shiftCount: number;
  readonly expenseCount: number;
  readonly totalMiles: number;
  readonly totalDurationMinutes: number;
  readonly grossCents: number;
  readonly tipsCents: number;
  readonly expensesCents: number;
  readonly netCents: number;
  readonly dollarsPerMile: number | null;
  readonly dollarsPerHour: number | null;
  readonly avgMpg: number | null;
  readonly fuelCostPerMile: number | null;
  readonly avgPricePerGallon: number | null;
  readonly fuelFillUpCount: number;
  readonly fuelIntervalCount: number;
}

/** Series of chronological monthly trend points for chart rendering. */
export interface MonthlyTrendsSummary {
  readonly months: readonly MonthlyTrendPoint[];
  readonly hasMultipleMonths: boolean;
}

/** Per-category and Vehicle vs. Non-Vehicle expense subtotals for tax reporting. */
export interface ExpenseCategoryBreakdown {
  readonly byCategoryCents: Readonly<Record<ExpenseCategory, number>>;
  readonly vehicleExpensesCents: number;
  readonly nonVehicleExpensesCents: number;
}

/** Aggregated earnings, mileage, duration, and net summary for a period. */
export interface PeriodSummary {
  readonly shiftCount: number;
  readonly expenseCount: number;
  readonly totalMiles: number;
  readonly totalDurationMinutes: number;
  readonly grossCents: number;
  readonly tipsCents: number;
  readonly totalIncomeCents: number;
  readonly expensesCents: number;
  readonly netCents: number;
  readonly dollarsPerMile: number | null;
  readonly dollarsPerHour: number | null;
  readonly fuel: FuelEconomySummary;
  readonly platforms: readonly PlatformBreakdownItem[];
  readonly expenseBreakdown: ExpenseCategoryBreakdown;
}

/** Supported structured logging levels. */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** Validated runtime configuration parsed from environment variables. */
export interface AppConfig {
  readonly appOrigin: string;
  readonly cookieSecure: boolean;
  readonly trustProxy: boolean;
  readonly port: number;
  readonly dbPath: string;
  readonly logLevel: LogLevel;
  readonly inviteBootstrapToken: string | undefined;
}

/** Per-category redaction counters produced by scrubSensitiveTextWithCounts. */
export interface ScrubCounts {
  secrets: number;
  emails: number;
  ips: number;
  macs: number;
  paths: number;
  hostnames: number;
  serials: number;
}

/** Read-only privacy-scrubbed diagnostics snapshot for /diag and support bundles. */
export interface DiagnosticsSnapshot {
  readonly version: string;
  readonly nodeVersion: string;
  readonly uptimeSeconds: number;
  readonly dbStatus: 'ok' | 'recovered' | 'error';
  readonly scrubCounts: ScrubCounts;
  readonly recentLogs: readonly string[];
  readonly lastCrashLog: string | null;
  readonly schemaVersion?: number | null;
  readonly quickCheck?: 'ok' | 'error' | 'unavailable';
  readonly corruptFileCount?: number;
  readonly recentLogFileTail?: readonly string[];
}

/** Input parameters for building a read-only diagnostics snapshot. */
export interface SnapshotInput {
  readonly version: string;
  readonly uptimeSeconds: number;
  readonly dbStatus: 'ok' | 'recovered' | 'error';
  readonly lastCrashLog?: string | null;
  readonly schemaVersion?: number | null;
  readonly quickCheck?: 'ok' | 'error' | 'unavailable';
  readonly corruptFileCount?: number;
  readonly recentLogFileTail?: readonly string[];
}

/** Structured logger interface with bounded ring buffer and diagnostics snapshot. */
export interface AppLogger {
  debug(subsystem: string, message: string): void;
  info(subsystem: string, message: string): void;
  warn(subsystem: string, message: string): void;
  error(subsystem: string, message: string): void;
  getRecentLogs(): readonly string[];
  buildDiagnosticsSnapshot(input: SnapshotInput): DiagnosticsSnapshot;
}

/** Metric basis used when measuring progress toward an earnings goal. */
export type GoalBasis = 'income' | 'net';

/** Preferred start day for weekly dashboard views and filter presets. */
export type WeekStartDay = 'mon' | 'sun';

/** Per-user preferences synced across devices in SQLite. */
export interface UserPreferences {
  readonly goalEnabled: boolean;
  readonly dailyGoalCents: number | null;
  readonly weeklyGoalCents: number | null;
  readonly goalBasis: GoalBasis;
  readonly weekStartDay: WeekStartDay;
  readonly updatedAt: string | null;
}

/** Partial update payload for user preferences (null clears a goal target). */
export interface UpdatePreferencesInput {
  readonly goalEnabled?: boolean;
  readonly dailyGoalCents?: number | null;
  readonly weeklyGoalCents?: number | null;
  readonly goalBasis?: GoalBasis;
  readonly weekStartDay?: WeekStartDay;
}

/** Computed progress snapshot for an earnings goal progress bar. */
export interface GoalProgress {
  readonly currentCents: number;
  readonly targetCents: number;
  readonly rawPercent: number;
  readonly barPercent: number;
  readonly remainingCents: number;
  readonly overCents: number;
  readonly reached: boolean;
}
