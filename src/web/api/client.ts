import { createBackupImportApi } from './backupImportClient.js';
import { createCatalogApi } from './catalogClient.js';
import type {
  ActiveShift,
  AuthStatus,
  ChangePasswordResult,
  CreatedInvite,
  DiagnosticsSnapshot,
  EndShiftPayload,
  Expense,
  ExpenseCategory,
  ExpenseHistoryPage,
  MonthlyTrendsSummary,
  NewExpensePayload,
  NewShiftPayload,
  PendingInvite,
  PeriodSummary,
  PublicUser,
  ReceiptMetadata,
  Shift,
  ShiftHistoryPage,
  StartShiftPayload,
  TaxExportScope,
  TaxYearPreview,
  UpdateActiveShiftPayload,
  UpdatePreferencesInput,
  UpdateVehicleInput,
  UserPreferences,
  Vehicle,
  NewVehicleInput,
} from './types.js';

/** Typed HTTP error returned by GigDocket API endpoints. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/** Same-origin JSON API client for GigDocket authentication, ledger CRUD, and diagnostics. */
export const api = {
  getAuthStatus: () => requestJson<AuthStatus>('/api/auth/status'),

  bootstrapAdmin: (payload: {
    username: string;
    password: string;
    bootstrapToken: string;
  }) =>
    requestJson<{ user: PublicUser }>('/api/auth/bootstrap', {
      method: 'POST',
      body: payload,
    }),

  login: (payload: { username: string; password: string }) =>
    requestJson<{ user: PublicUser }>('/api/auth/login', {
      method: 'POST',
      body: payload,
    }),

  registerWithInvite: (payload: {
    username: string;
    password: string;
    inviteToken: string;
  }) =>
    requestJson<{ user: PublicUser }>('/api/auth/register', {
      method: 'POST',
      body: payload,
    }),

  logout: () => requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  changePassword: (payload: { currentPassword: string; newPassword: string }) =>
    requestJson<{ ok: boolean } & ChangePasswordResult>(
      '/api/auth/change-password',
      {
        method: 'POST',
        body: payload,
      },
    ),

  logoutAll: () =>
    requestJson<{ ok: boolean; revokedSessions: number }>('/api/auth/logout-all', {
      method: 'POST',
    }),

  listInvites: () =>
    requestJson<{ invites: PendingInvite[] }>('/api/auth/invites'),

  createInvite: () =>
    requestJson<{ invite: CreatedInvite }>('/api/auth/invites', {
      method: 'POST',
    }),

  revokeInvite: (id: string) =>
    requestJson<{ revoked: boolean }>(
      `/api/auth/invites/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      },
    ),

  listShifts: (
    params: {
      from?: string;
      to?: string;
      platform?: string;
      vehicleId?: string;
      q?: string;
      limit?: number;
      offset?: number;
    } = {},
  ) =>
    requestJson<ShiftHistoryPage>(`/api/shifts${buildQuerySuffix(params)}`),

  createShift: (payload: NewShiftPayload) =>
    requestJson<{ shift: Shift }>('/api/shifts', {
      method: 'POST',
      body: payload,
    }),

  updateShift: (id: string, payload: NewShiftPayload) =>
    requestJson<{ shift: Shift }>(`/api/shifts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: payload,
    }),

  deleteShift: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/shifts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getActiveShift: () =>
    requestJson<{ activeShift: ActiveShift | null }>('/api/shifts/active'),

  startShift: (payload: StartShiftPayload) =>
    requestJson<{ activeShift: ActiveShift }>('/api/shifts/active', {
      method: 'POST',
      body: payload,
    }),

  updateActiveShift: (payload: UpdateActiveShiftPayload) =>
    requestJson<{ activeShift: ActiveShift }>('/api/shifts/active', {
      method: 'PATCH',
      body: payload,
    }),

  endShift: (payload: EndShiftPayload) =>
    requestJson<{ shift: Shift }>('/api/shifts/active/end', {
      method: 'POST',
      body: payload,
    }),

  cancelActiveShift: () =>
    requestJson<{ cancelled: boolean }>('/api/shifts/active', {
      method: 'DELETE',
    }),

  listExpenses: (
    params: {
      from?: string;
      to?: string;
      category?: ExpenseCategory;
      vehicleId?: string;
      q?: string;
      limit?: number;
      offset?: number;
    } = {},
  ) =>
    requestJson<ExpenseHistoryPage>(
      `/api/expenses${buildQuerySuffix(params)}`,
    ),

  createExpense: (payload: NewExpensePayload) =>
    requestJson<{ expense: Expense }>('/api/expenses', {
      method: 'POST',
      body: payload,
    }),

  updateExpense: (id: string, payload: NewExpensePayload) =>
    requestJson<{ expense: Expense }>(
      `/api/expenses/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: payload,
      },
    ),

  deleteExpense: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/expenses/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  uploadExpenseReceipt: async (expenseId: string, file: Blob | File) => {
    const form = new FormData();
    form.set('receipt', file);
    const res = await fetch(
      `/api/expenses/${encodeURIComponent(expenseId)}/receipt`,
      {
        method: 'POST',
        credentials: 'same-origin',
        body: form,
      },
    );
    return parseApiResponse<{ receipt: ReceiptMetadata }>(res);
  },

  deleteExpenseReceipt: (expenseId: string) =>
    requestJson<{ deleted: boolean }>(
      `/api/expenses/${encodeURIComponent(expenseId)}/receipt`,
      {
        method: 'DELETE',
      },
    ),

  getExpenseReceiptUrl: (expenseId: string, cacheBuster?: string) => {
    const base = `/api/expenses/${encodeURIComponent(expenseId)}/receipt`;
    return cacheBuster ? `${base}?v=${encodeURIComponent(cacheBuster)}` : base;
  },

  getSummary: (params: { from?: string; to?: string } = {}) =>
    requestJson<{ summary: PeriodSummary }>(
      `/api/summary${buildQuerySuffix(params)}`,
    ),

  getMonthlyTrends: (months = 12) =>
    requestJson<MonthlyTrendsSummary>(
      `/api/insights/trends?months=${encodeURIComponent(String(months))}`,
    ),

  getPreferences: () =>
    requestJson<{ preferences: UserPreferences }>('/api/preferences'),

  updatePreferences: (payload: UpdatePreferencesInput) =>
    requestJson<{ preferences: UserPreferences }>('/api/preferences', {
      method: 'PATCH',
      body: payload,
    }),

  getTaxExportPreview: (year: TaxExportScope) =>
    requestJson<{ preview: TaxYearPreview }>(
      `/api/export/preview?year=${encodeURIComponent(String(year))}`,
    ),

  downloadTaxCsv: (type: 'shifts' | 'expenses', year: TaxExportScope) =>
    downloadBinary(
      `/api/export/csv?type=${type}&year=${encodeURIComponent(String(year))}`,
      `hivedocket-${type}-${String(year)}.csv`,
    ),

  downloadTaxPacket: (year: TaxExportScope, irsRateCents: number) =>
    downloadBinary(
      `/api/export/packet?year=${encodeURIComponent(String(year))}&irsRateCents=${Math.round(irsRateCents)}`,
      `hivedocket-tax-packet-${String(year)}.zip`,
    ),

  listVehicles: (options?: { includeArchived?: boolean }) =>
    requestJson<{ vehicles: Vehicle[] }>(
      options?.includeArchived
        ? '/api/vehicles?includeArchived=true'
        : '/api/vehicles',
    ),

  createVehicle: (payload: NewVehicleInput) =>
    requestJson<{ vehicle: Vehicle }>('/api/vehicles', {
      method: 'POST',
      body: payload,
    }),

  updateVehicle: (id: string, payload: UpdateVehicleInput) =>
    requestJson<{ vehicle: Vehicle }>(
      `/api/vehicles/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: payload,
      },
    ),

  deleteVehicle: (id: string) =>
    requestJson<{ deleted: boolean }>(
      `/api/vehicles/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      },
    ),

  downloadAdminBackup: () =>
    downloadBinary('/api/admin/backup', 'hivedocket-backup.db'),

  parseImportCsv: (text: string) =>
    requestJson<import('./importTypes.js').ImportParseResult>('/api/import/parse', {
      method: 'POST',
      body: { text },
    }),

  detectImportMapping: (headers: readonly string[], entityType: import('./importTypes.js').ImportEntityType) =>
    requestJson<{ mapping: import('./importTypes.js').ColumnMapping }>('/api/import/detect', {
      method: 'POST',
      body: { headers, entityType },
    }),

  previewImport: (payload: {
    text: string;
    mapping: import('./importTypes.js').ColumnMapping;
    entityType: import('./importTypes.js').ImportEntityType;
    defaults?: import('./importTypes.js').ImportDefaults;
    rowOverrides?: import('./importTypes.js').ImportRowOverrides;
    excludedRowIndexes?: readonly number[];
  }) =>
    requestJson<import('./importTypes.js').ImportPreviewResult>('/api/import/preview', {
      method: 'POST',
      body: payload,
    }),

  commitImport: (payload: {
    text: string;
    mapping: import('./importTypes.js').ColumnMapping;
    entityType: import('./importTypes.js').ImportEntityType;
    fileName?: string;
    defaults?: import('./importTypes.js').ImportDefaults;
    rowOverrides?: import('./importTypes.js').ImportRowOverrides;
    excludedRowIndexes?: readonly number[];
  }) =>
    requestJson<import('./importTypes.js').ImportCommitResult>('/api/import/commit', {
      method: 'POST',
      body: payload,
    }),

  listImportPresets: (entityType?: import('./importTypes.js').ImportEntityType) =>
    requestJson<{ presets: import('./importTypes.js').ImportPreset[] }>(
      `/api/import/presets${entityType ? `?type=${encodeURIComponent(entityType)}` : ''}`,
    ),

  saveImportPreset: (payload: {
    name: string;
    entityType: import('./importTypes.js').ImportEntityType;
    columnMapping: import('./importTypes.js').ColumnMapping;
  }) =>
    requestJson<{ preset: import('./importTypes.js').ImportPreset }>('/api/import/presets', {
      method: 'POST',
      body: payload,
    }),

  deleteImportPreset: (id: string) =>
    requestJson<{ deleted: boolean }>(
      `/api/import/presets/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),

  getDiagnostics: () => requestJson<DiagnosticsSnapshot>('/diag'),

  ...createCatalogApi(requestJson),
  ...createBackupImportApi({ requestJson, parseApiResponse }),
};

async function requestJson<T>(
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {};
  const init: RequestInit = {
    method,
    credentials: 'same-origin',
    headers,
  };

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }

  const res = await fetch(path, init);
  return parseApiResponse<T>(res);
}

async function parseApiResponse<T>(res: Response): Promise<T> {
  if (res.status === 204) {
    return undefined as T;
  }

  let data: unknown = null;
  let parsedOk = false;
  try {
    data = await res.json();
    parsedOk = true;
  } catch {
    data = null;
  }

  if (!res.ok) {
    const record =
      data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
    const errCode =
      typeof record.error === 'string' ? record.error : 'HTTP_ERROR';
    const errMessage =
      typeof record.message === 'string'
        ? record.message
        : `Request failed (${res.status})`;
    throw new ApiError(res.status, errCode, errMessage);
  }

  if (!parsedOk) {
    throw new ApiError(
      res.status,
      'INVALID_RESPONSE',
      'Unexpected server response format',
    );
  }

  return data as T;
}

async function downloadBinary(
  path: string,
  fallbackFilename: string,
): Promise<{ blob: Blob; filename: string }> {
  const res = await fetch(path, {
    method: 'GET',
    credentials: 'same-origin',
  });

  if (!res.ok) {
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    const record =
      data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
    const errCode =
      typeof record.error === 'string' ? record.error : 'HTTP_ERROR';
    const errMessage =
      typeof record.message === 'string'
        ? record.message
        : `Download failed (${res.status})`;
    throw new ApiError(res.status, errCode, errMessage);
  }

  const blob = await res.blob();
  const filename = parseFilenameFromDisposition(
    res.headers.get('content-disposition'),
    fallbackFilename,
  );
  return { blob, filename };
}

function parseFilenameFromDisposition(
  header: string | null,
  fallback: string,
): string {
  if (!header) return fallback;
  const match = /filename="([^"]+)"/i.exec(header);
  const candidate = match?.[1]?.trim();
  if (!candidate || candidate.includes('/') || candidate.includes('\\')) {
    return fallback;
  }
  return candidate;
}

function buildQuerySuffix(params: {
  from?: string;
  to?: string;
  platform?: string;
  category?: string;
  vehicleId?: string;
  q?: string;
  limit?: number;
  offset?: number;
}): string {
  const qs = new URLSearchParams();
  if (params.from) qs.set('from', params.from);
  if (params.to) qs.set('to', params.to);
  if (params.platform) qs.set('platform', params.platform);
  if (params.category) qs.set('category', params.category);
  if (params.vehicleId) qs.set('vehicleId', params.vehicleId);
  if (params.q) qs.set('q', params.q);
  if (params.limit !== undefined) qs.set('limit', String(params.limit));
  if (params.offset !== undefined) qs.set('offset', String(params.offset));
  const query = qs.toString();
  return query ? `?${query}` : '';
}
