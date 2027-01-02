import { z } from 'zod';
import { isOdometerRequiredCategory } from './categories.js';
import type {
  AppConfig,
  EndShiftInput,
  NewExpenseInput,
  NewShiftInput,
  StartShiftInput,
  UpdateActiveShiftInput,
  UpdatePreferencesInput,
} from './types.js';

/** Allowed earnings goal basis literals shared by validation and repositories. */
export const GOAL_BASES = ['income', 'net'] as const;

/** Allowed work-week start day literals shared by validation and repositories. */
export const WEEK_START_DAYS = ['mon', 'sun'] as const;

/** Allowed expense category literals shared by runtime validation and repositories. */
export const EXPENSE_CATEGORIES = [
  'fuel',
  'maintenance',
  'parking_tolls',
  'supplies',
  'phone',
  'insurance',
  'non_car',
  'other',
] as const;

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const USERNAME_RE = /^[a-zA-Z0-9._-]{3,32}$/;

/** Validates a real calendar date in YYYY-MM-DD format. */
export const isoDateSchema = z
  .string()
  .trim()
  .refine((val) => {
    const m = ISO_DATE_RE.exec(val);
    return m !== null && isValidCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]));
  }, 'Expected a valid YYYY-MM-DD calendar date');

/** Validates an ISO-8601 date-time string with timezone offset or Z. */
export const isoTimestampSchema = z
  .string()
  .trim()
  .refine((val) => {
    const m = ISO_TIMESTAMP_RE.exec(val);
    if (!m || !isValidCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]))) return false;
    return Number.isFinite(Date.parse(val));
  }, 'Expected a valid ISO-8601 timestamp');

/** Validates a GigDocket username (3–32 chars, letters/digits/._-). */
export const usernameSchema = z
  .string()
  .trim()
  .regex(
    USERNAME_RE,
    'Username must be 3–32 characters using letters, numbers, ., _, or -',
  );

/** Validates a GigDocket password (12–128 characters). */
export const passwordSchema = z
  .string()
  .min(12, 'Password must be at least 12 characters')
  .max(128, 'Password must be at most 128 characters');

/** Validates an individual platform pay split leg on a multi-app shift. */
export const shiftSplitInputSchema = z.object({
  platform: z
    .string()
    .trim()
    .min(1, 'Split platform is required')
    .max(64, 'Split platform must be at most 64 characters'),
  grossCents: z
    .number()
    .int('Split gross pay must be an integer number of cents')
    .min(0, 'Split gross pay cannot be negative')
    .max(100_000_000, 'Split gross pay is out of range'),
  tipsCents: z
    .number()
    .int('Split tips must be an integer number of cents')
    .min(0, 'Split tips cannot be negative')
    .max(100_000_000, 'Split tips are out of range')
    .optional(),
});

const stopsCountSchema = z
  .number()
  .int('Stops must be a whole number')
  .min(0, 'Stops cannot be negative')
  .max(10_000, 'Stops is out of range')
  .nullable()
  .optional();

const shiftSplitsArraySchema = z
  .array(shiftSplitInputSchema)
  .max(10, 'At most 10 app splits are allowed per shift')
  .optional();

const vehicleIdSchema = z
  .string()
  .trim()
  .min(1, 'Vehicle ID cannot be empty')
  .max(64, 'Vehicle ID must be at most 64 characters')
  .nullable()
  .optional();

/** Validates a new shift payload, enforcing endOdometer > startOdometer and integer cents. */
export const newShiftSchema: z.ZodType<NewShiftInput> = z
  .object({
    shiftDate: isoDateSchema,
    platform: z
      .string()
      .trim()
      .min(1, 'Platform is required')
      .max(64, 'Platform must be at most 64 characters'),
    startOdometer: z
      .number()
      .finite('Start odometer must be finite')
      .min(0, 'Start odometer cannot be negative')
      .max(9_999_999, 'Start odometer is out of range'),
    endOdometer: z
      .number()
      .finite('End odometer must be finite')
      .min(0, 'End odometer cannot be negative')
      .max(9_999_999, 'End odometer is out of range'),
    grossCents: z
      .number()
      .int('Gross pay must be an integer number of cents')
      .min(0, 'Gross pay cannot be negative')
      .max(100_000_000, 'Gross pay is out of range'),
    tipsCents: z
      .number()
      .int('Tips must be an integer number of cents')
      .min(0, 'Tips cannot be negative')
      .max(100_000_000, 'Tips are out of range')
      .optional(),
    stopsCount: stopsCountSchema,
    splits: shiftSplitsArraySchema,
    vehicleId: vehicleIdSchema,
    notes: z
      .string()
      .trim()
      .max(500, 'Notes must be at most 500 characters')
      .optional(),
    startedAt: isoTimestampSchema.optional(),
    endedAt: isoTimestampSchema.optional(),
  })
  .superRefine((data, ctx) => {
    if (data.endOdometer <= data.startOdometer) {
      ctx.addIssue({
        code: 'custom',
        path: ['endOdometer'],
        message: 'End odometer must be strictly greater than start odometer',
      });
    }

    const hasStart = data.startedAt !== undefined;
    const hasEnd = data.endedAt !== undefined;
    if (hasStart !== hasEnd) {
      ctx.addIssue({
        code: 'custom',
        path: [hasStart ? 'endedAt' : 'startedAt'],
        message: 'Start time and end time must both be provided together',
      });
    } else if (data.startedAt !== undefined && data.endedAt !== undefined) {
      if (Date.parse(data.endedAt) < Date.parse(data.startedAt)) {
        ctx.addIssue({
          code: 'custom',
          path: ['endedAt'],
          message: 'End time must be at or after start time',
        });
      }
    }
  });

/** Validates the payload for starting a live shift (start odometer optional until at car). */
export const startShiftSchema: z.ZodType<StartShiftInput> = z.object({
  startOdometer: z
    .number()
    .finite('Start odometer must be finite')
    .min(0, 'Start odometer cannot be negative')
    .max(9_999_999, 'Start odometer is out of range')
    .nullable()
    .optional(),
  stopsCount: stopsCountSchema,
  vehicleId: vehicleIdSchema,
  startedAt: isoTimestampSchema.optional(),
  notes: z
    .string()
    .trim()
    .max(500, 'Notes must be at most 500 characters')
    .optional(),
});

/** Validates updating an active live shift's start odometer, absolute stops count, or atomic stops delta. */
export const updateActiveShiftSchema: z.ZodType<UpdateActiveShiftInput> = z
  .object({
    startOdometer: z
      .number()
      .finite('Start odometer must be finite')
      .min(0, 'Start odometer cannot be negative')
      .max(9_999_999, 'Start odometer is out of range')
      .optional(),
    stopsCount: stopsCountSchema,
    stopsDelta: z
      .number()
      .int('Stops delta must be a whole number')
      .min(-10_000, 'Stops delta is out of range')
      .max(10_000, 'Stops delta is out of range')
      .optional(),
  })
  .superRefine((data, ctx) => {
    const hasStartOdo = data.startOdometer !== undefined;
    const hasStopsCount = data.stopsCount !== undefined;
    const hasStopsDelta = data.stopsDelta !== undefined;
    if (!hasStartOdo && !hasStopsCount && !hasStopsDelta) {
      ctx.addIssue({
        code: 'custom',
        message: 'At least one active shift field (startOdometer, stopsCount, or stopsDelta) is required',
      });
    }
    if (hasStopsCount && hasStopsDelta) {
      ctx.addIssue({
        code: 'custom',
        path: ['stopsDelta'],
        message: 'Provide either stopsCount or stopsDelta, not both',
      });
    }
  });

/** Validates the payload for ending an active shift. */
export const endShiftSchema: z.ZodType<EndShiftInput> = z.object({
  endOdometer: z
    .number()
    .finite('End odometer must be finite')
    .min(0, 'End odometer cannot be negative')
    .max(9_999_999, 'End odometer is out of range'),
  platform: z
    .string()
    .trim()
    .min(1, 'Platform is required')
    .max(64, 'Platform must be at most 64 characters'),
  grossCents: z
    .number()
    .int('Gross pay must be an integer number of cents')
    .min(0, 'Gross pay cannot be negative')
    .max(100_000_000, 'Gross pay is out of range'),
  tipsCents: z
    .number()
    .int('Tips must be an integer number of cents')
    .min(0, 'Tips cannot be negative')
    .max(100_000_000, 'Tips are out of range')
    .optional(),
  stopsCount: stopsCountSchema,
  splits: shiftSplitsArraySchema,
  vehicleId: vehicleIdSchema,
  notes: z
    .string()
    .trim()
    .max(500, 'Notes must be at most 500 characters')
    .optional(),
  endedAt: isoTimestampSchema.optional(),
  shiftDate: isoDateSchema.optional(),
  startOdometer: z
    .number()
    .finite('Start odometer must be finite')
    .min(0, 'Start odometer cannot be negative')
    .max(9_999_999, 'Start odometer is out of range')
    .optional(),
});

/** Validates a new expense payload with positive integer-cent amount and category-specific vehicle/fuel rules. */
export const newExpenseSchema: z.ZodType<NewExpenseInput> = z
  .object({
    expenseDate: isoDateSchema,
    category: z.enum(EXPENSE_CATEGORIES),
    amountCents: z
      .number()
      .int('Amount must be an integer number of cents')
      .positive('Amount must be greater than zero')
      .max(100_000_000, 'Amount is out of range'),
    store: z
      .string()
      .trim()
      .max(100, 'Store must be at most 100 characters')
      .optional(),
    location: z
      .string()
      .trim()
      .max(150, 'Location must be at most 150 characters')
      .optional(),
    odometer: z
      .number()
      .finite('Odometer must be finite')
      .min(0, 'Odometer cannot be negative')
      .max(9_999_999, 'Odometer is out of range')
      .nullable()
      .optional(),
    fuelGallons: z
      .number()
      .finite('Fuel gallons must be finite')
      .positive('Fuel gallons must be greater than zero')
      .max(1_000, 'Fuel gallons is out of range')
      .nullable()
      .optional(),
    isFullTank: z.boolean().nullable().optional(),
    vehicleId: vehicleIdSchema,
    notes: z
      .string()
      .trim()
      .max(500, 'Notes must be at most 500 characters')
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (
      isOdometerRequiredCategory(data.category) &&
      (data.odometer === undefined || data.odometer === null)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['odometer'],
        message: 'Odometer reading is required for fuel and maintenance expenses',
      });
    }

    if (
      data.category === 'fuel' &&
      (data.fuelGallons === undefined || data.fuelGallons === null)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['fuelGallons'],
        message: 'Fuel bought (gallons) is required for fuel expenses',
      });
    }
  });

/** Validates partial updates to per-user earnings goal preferences. */
export const updatePreferencesSchema: z.ZodType<UpdatePreferencesInput> = z
  .object({
    goalEnabled: z.boolean().optional(),
    dailyGoalCents: z
      .number()
      .int('Daily goal must be an integer number of cents')
      .min(0, 'Daily goal cannot be negative')
      .max(100_000_000, 'Daily goal is out of range')
      .nullable()
      .optional(),
    weeklyGoalCents: z
      .number()
      .int('Weekly goal must be an integer number of cents')
      .min(0, 'Weekly goal cannot be negative')
      .max(100_000_000, 'Weekly goal is out of range')
      .nullable()
      .optional(),
    goalBasis: z.enum(GOAL_BASES).optional(),
    weekStartDay: z.enum(WEEK_START_DAYS).optional(),
  })
  .refine(
    (data) =>
      data.goalEnabled !== undefined ||
      data.dailyGoalCents !== undefined ||
      data.weeklyGoalCents !== undefined ||
      data.goalBasis !== undefined ||
      data.weekStartDay !== undefined,
    'At least one preference field is required',
  );

/**
 * Computes rounded shift duration in whole minutes between two ISO-8601 timestamps.
 * Throws if either timestamp is invalid or if `endedAt` precedes `startedAt`.
 */
export function computeDurationMinutes(startedAt: string, endedAt: string): number {
  const startMs = Date.parse(startedAt);
  const endMs = Date.parse(endedAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    throw new Error('Invalid shift timestamp');
  }
  if (endMs < startMs) {
    throw new Error('End timestamp must be at or after start timestamp');
  }
  return Math.round((endMs - startMs) / 60_000);
}

/**
 * Parses and validates runtime environment configuration.
 * Throws a ZodError if APP_ORIGIN or any other setting is invalid.
 */
export function parseEnvConfig(env: Record<string, string | undefined>): AppConfig {
  const parsed = envConfigSchema.parse({
    APP_ORIGIN: env.APP_ORIGIN,
    COOKIE_SECURE: env.COOKIE_SECURE,
    TRUST_PROXY: env.TRUST_PROXY,
    PORT: env.PORT,
    DB_PATH: env.DB_PATH,
    LOG_LEVEL: env.LOG_LEVEL,
    INVITE_BOOTSTRAP_TOKEN: env.INVITE_BOOTSTRAP_TOKEN,
  });

  return {
    appOrigin: parsed.APP_ORIGIN,
    cookieSecure: parsed.COOKIE_SECURE,
    trustProxy: parsed.TRUST_PROXY,
    port: parsed.PORT,
    dbPath: parsed.DB_PATH,
    logLevel: parsed.LOG_LEVEL,
    inviteBootstrapToken: parsed.INVITE_BOOTSTRAP_TOKEN,
  };
}

const appOriginSchema = z
  .string()
  .trim()
  .refine((val) => {
    try {
      const parsed = new URL(val);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'APP_ORIGIN must be a valid http:// or https:// URL')
  .transform((val) => new URL(val).origin);

const boolEnvSchema = (fallback: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(fallback)
    .transform((val) => val === 'true');

const portSchema = z
  .string()
  .trim()
  .default('3000')
  .refine((val) => /^\d+$/.test(val), 'PORT must be an integer')
  .transform((val) => Number(val))
  .refine((n) => n >= 1 && n <= 65535, 'PORT must be between 1 and 65535');

const envConfigSchema = z.object({
  APP_ORIGIN: appOriginSchema,
  COOKIE_SECURE: boolEnvSchema('true'),
  TRUST_PROXY: boolEnvSchema('false'),
  PORT: portSchema,
  DB_PATH: z
    .string()
    .trim()
    .min(1, 'DB_PATH cannot be empty')
    .default('/data/hivedocket.db'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  INVITE_BOOTSTRAP_TOKEN: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : undefined)),
});

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}
