import {
  EXPENSE_CATEGORIES,
  isoDateSchema,
  type ExpenseCategory,
  type ExpenseListFilter,
  type ListFilterOptions,
  type ShiftListFilter,
} from '../../core/index.js';

/** Result returned by query-string parsers in ledger routes. */
export type QueryParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string };

/** Common date, search, and pagination bounds parsed for history endpoints. */
export interface CommonHistoryQuery {
  readonly fromDate?: string;
  readonly toDate?: string;
  readonly query?: string;
  readonly limit?: number;
  readonly offset?: number;
}

const EXPENSE_CATEGORY_SET = new Set<string>(EXPENSE_CATEGORIES);

/** Parses `from`, `to`, and `limit` query parameters for ledger list/summary calls. */
export function parseListQuery(
  fromRaw: string | undefined,
  toRaw: string | undefined,
  limitRaw: string | undefined,
): QueryParseResult<ListFilterOptions> {
  let fromDate: string | undefined;
  let toDate: string | undefined;
  let limit: number | undefined;

  if (fromRaw !== undefined && fromRaw.length > 0) {
    const parsed = isoDateSchema.safeParse(fromRaw);
    if (!parsed.success) {
      return { ok: false, message: 'Invalid "from" date (expected YYYY-MM-DD)' };
    }
    fromDate = parsed.data;
  }

  if (toRaw !== undefined && toRaw.length > 0) {
    const parsed = isoDateSchema.safeParse(toRaw);
    if (!parsed.success) {
      return { ok: false, message: 'Invalid "to" date (expected YYYY-MM-DD)' };
    }
    toDate = parsed.data;
  }

  if (limitRaw !== undefined && limitRaw.length > 0) {
    const num = Number(limitRaw);
    if (!Number.isInteger(num) || num < 1 || num > 500) {
      return { ok: false, message: 'Invalid "limit" (expected integer 1..500)' };
    }
    limit = num;
  }

  return {
    ok: true,
    value: {
      ...(fromDate ? { fromDate } : {}),
      ...(toDate ? { toDate } : {}),
      ...(limit !== undefined ? { limit } : {}),
    },
  };
}

/** Parses common date-range ordering, search text `q`, `limit`, and `offset` bounds. */
export function parseCommonHistoryQuery(
  fromRaw: string | undefined,
  toRaw: string | undefined,
  queryRaw: string | undefined,
  limitRaw: string | undefined,
  offsetRaw: string | undefined,
): QueryParseResult<CommonHistoryQuery> {
  const listBase = parseListQuery(fromRaw, toRaw, limitRaw);
  if (!listBase.ok) return listBase;

  if (
    listBase.value.fromDate &&
    listBase.value.toDate &&
    listBase.value.fromDate > listBase.value.toDate
  ) {
    return { ok: false, message: '"from" date must be on or before "to" date' };
  }

  let query: string | undefined;
  if (queryRaw !== undefined) {
    const trimmed = queryRaw.trim();
    if (trimmed.length > 100) {
      return { ok: false, message: 'Invalid "q" (max 100 characters)' };
    }
    if (trimmed.length > 0) {
      query = trimmed;
    }
  }

  let offset: number | undefined;
  if (offsetRaw !== undefined && offsetRaw.length > 0) {
    const num = Number(offsetRaw);
    if (!Number.isInteger(num) || num < 0 || num > 100_000) {
      return {
        ok: false,
        message: 'Invalid "offset" (expected integer 0..100000)',
      };
    }
    offset = num;
  }

  return {
    ok: true,
    value: {
      ...listBase.value,
      ...(query ? { query } : {}),
      ...(offset !== undefined ? { offset } : {}),
    },
  };
}

/** Parses shift history query parameters including optional `platform` and `vehicleId` filters. */
export function parseShiftHistoryQuery(
  fromRaw: string | undefined,
  toRaw: string | undefined,
  platformRaw: string | undefined,
  queryRaw: string | undefined,
  limitRaw: string | undefined,
  offsetRaw: string | undefined,
  vehicleIdRaw?: string | undefined,
): QueryParseResult<ShiftListFilter> {
  const base = parseCommonHistoryQuery(fromRaw, toRaw, queryRaw, limitRaw, offsetRaw);
  if (!base.ok) return base;

  let platform: string | undefined;
  if (platformRaw !== undefined) {
    const trimmed = platformRaw.trim();
    if (trimmed.length > 64) {
      return { ok: false, message: 'Invalid "platform" (max 64 characters)' };
    }
    if (trimmed.length > 0) {
      platform = trimmed;
    }
  }

  let vehicleId: string | undefined;
  if (vehicleIdRaw !== undefined) {
    const trimmed = vehicleIdRaw.trim();
    if (trimmed.length > 64) {
      return { ok: false, message: 'Invalid "vehicleId" (max 64 characters)' };
    }
    if (trimmed.length > 0) {
      vehicleId = trimmed;
    }
  }

  return {
    ok: true,
    value: {
      ...base.value,
      ...(platform ? { platform } : {}),
      ...(vehicleId ? { vehicleId } : {}),
    },
  };
}

/** Parses expense history query parameters including optional `category` and `vehicleId` filters. */
export function parseExpenseHistoryQuery(
  fromRaw: string | undefined,
  toRaw: string | undefined,
  categoryRaw: string | undefined,
  queryRaw: string | undefined,
  limitRaw: string | undefined,
  offsetRaw: string | undefined,
  vehicleIdRaw?: string | undefined,
): QueryParseResult<ExpenseListFilter> {
  const base = parseCommonHistoryQuery(fromRaw, toRaw, queryRaw, limitRaw, offsetRaw);
  if (!base.ok) return base;

  let category: ExpenseCategory | undefined;
  if (categoryRaw !== undefined) {
    const trimmed = categoryRaw.trim();
    if (trimmed.length > 0) {
      if (!EXPENSE_CATEGORY_SET.has(trimmed)) {
        return { ok: false, message: 'Invalid "category"' };
      }
      category = trimmed as ExpenseCategory;
    }
  }

  let vehicleId: string | undefined;
  if (vehicleIdRaw !== undefined) {
    const trimmed = vehicleIdRaw.trim();
    if (trimmed.length > 64) {
      return { ok: false, message: 'Invalid "vehicleId" (max 64 characters)' };
    }
    if (trimmed.length > 0) {
      vehicleId = trimmed;
    }
  }

  return {
    ok: true,
    value: {
      ...base.value,
      ...(category ? { category } : {}),
      ...(vehicleId ? { vehicleId } : {}),
    },
  };
}
