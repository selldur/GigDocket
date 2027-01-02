import { Hono } from 'hono';
import {
  MAX_TAX_PACKET_BYTES,
  buildExpensesCsv,
  buildReceiptArchivePath,
  buildShiftsCsv,
  buildTaxSummaryCsv,
  computeSummary,
  createZipArchive,
  listAvailableTaxYears,
  listExpenses,
  listExpensesWithReceiptStorage,
  listFuelAnchorChainBefore,
  listShifts,
  mimeTypeToExt,
  readReceiptFile,
  resolveReceiptRoot,
  type ListFilterOptions,
  type TaxExportScope,
  type TaxYearPreview,
  type ZipEntryInput,
} from '../../core/index.js';
import { requireAuth } from '../middleware/auth.js';
import type { AppEnv, ServerDependencies } from '../types.js';

const MIN_TAX_YEAR = 2000;
const MAX_TAX_YEAR = 2100;
const DEFAULT_IRS_RATE_CENTS = 70;
const TEXT_ENCODER = new TextEncoder();

/** Creates authenticated, user-scoped tax export routes under `/api/export/*`. */
export function createExportRoutes(deps: ServerDependencies): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/export/*', requireAuth);

  routes.get('/export/preview', (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json(
        { error: 'UNAUTHORIZED', message: 'Authentication required' },
        401,
      );
    }

    const now = deps.now ? deps.now() : new Date();
    const scope = parseTaxScope(c.req.query('year'), now);
    if (!scope.ok) {
      return c.json({ error: 'VALIDATION_ERROR', message: scope.message }, 400);
    }

    const range = scopeToDateRange(scope.value);
    const availableYears = listAvailableTaxYears(deps.db, session.user.id);
    const shifts = listShifts(deps.db, session.user.id, range);
    const expenses = listExpenses(deps.db, session.user.id, range);
    const fuelAnchor = range.fromDate
      ? listFuelAnchorChainBefore(deps.db, session.user.id, range.fromDate)
      : [];
    const summary = computeSummary(shifts, expenses, fuelAnchor);

    let receiptCount = 0;
    let receiptTotalBytes = 0;
    for (const expense of expenses) {
      if (expense.receipt) {
        receiptCount += 1;
        receiptTotalBytes += expense.receipt.sizeBytes;
      }
    }

    const preview: TaxYearPreview = {
      year: scope.value,
      availableYears,
      summary,
      receiptCount,
      receiptTotalBytes,
    };
    return c.json({ preview });
  });

  routes.get('/export/csv', (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json(
        { error: 'UNAUTHORIZED', message: 'Authentication required' },
        401,
      );
    }

    const exportType = c.req.query('type');
    if (exportType !== 'shifts' && exportType !== 'expenses') {
      return c.json(
        {
          error: 'VALIDATION_ERROR',
          message: 'Invalid "type" (expected "shifts" or "expenses")',
        },
        400,
      );
    }

    const now = deps.now ? deps.now() : new Date();
    const scope = parseTaxScope(c.req.query('year'), now);
    if (!scope.ok) {
      return c.json({ error: 'VALIDATION_ERROR', message: scope.message }, 400);
    }

    const range = scopeToDateRange(scope.value);
    const filename = `hivedocket-${exportType}-${scope.value}.csv`;
    let csv: string;
    let rowCount: number;

    if (exportType === 'shifts') {
      const shifts = listShifts(deps.db, session.user.id, range);
      csv = buildShiftsCsv(shifts);
      rowCount = shifts.length;
    } else {
      const expenses = listExpenses(deps.db, session.user.id, range);
      csv = buildExpensesCsv(expenses);
      rowCount = expenses.length;
    }

    deps.logger.info(
      'export',
      `Exported ${exportType} CSV (scope=${String(scope.value)}, rows=${rowCount})`,
    );

    return c.body(csv, 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
  });

  routes.get('/export/packet', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json(
        { error: 'UNAUTHORIZED', message: 'Authentication required' },
        401,
      );
    }

    const now = deps.now ? deps.now() : new Date();
    const scope = parseTaxScope(c.req.query('year'), now);
    if (!scope.ok) {
      return c.json({ error: 'VALIDATION_ERROR', message: scope.message }, 400);
    }

    const irsRate = parseIrsRateCents(c.req.query('irsRateCents'));
    if (!irsRate.ok) {
      return c.json({ error: 'VALIDATION_ERROR', message: irsRate.message }, 400);
    }

    const range = scopeToDateRange(scope.value);
    const shifts = listShifts(deps.db, session.user.id, range);
    const expenses = listExpensesWithReceiptStorage(
      deps.db,
      session.user.id,
      range,
    );
    const fuelAnchor = range.fromDate
      ? listFuelAnchorChainBefore(deps.db, session.user.id, range.fromDate)
      : [];
    const summary = computeSummary(shifts, expenses, fuelAnchor);
    const receiptRoot = deps.receiptRoot ?? resolveReceiptRoot(deps.config.dbPath);

    const receiptPathsByExpenseId = new Map<string, string>();
    const usedPaths = new Set<string>();
    const receiptEntries: ZipEntryInput[] = [];
    const missingLines: string[] = [];
    let runningBytes = 0;

    for (const expense of expenses) {
      if (!expense.receipt || !expense.receiptStorageKey) continue;

      if (runningBytes + expense.receipt.sizeBytes > MAX_TAX_PACKET_BYTES) {
        return packetTooLargeResponse(c);
      }

      const bytes = await readReceiptFile(receiptRoot, expense.receiptStorageKey);
      if (!bytes) {
        deps.logger.warn(
          'export',
          `Receipt file missing on disk during tax packet export (scope=${String(scope.value)}, expenseId=${expense.id.slice(0, 8)})`,
        );
        missingLines.push(
          `${expense.expenseDate} | ${expense.category} | ${(expense.amountCents / 100).toFixed(2)} USD | id=${expense.id.slice(0, 8)} (file missing on disk)`,
        );
        continue;
      }

      runningBytes += bytes.byteLength;
      if (runningBytes > MAX_TAX_PACKET_BYTES) {
        return packetTooLargeResponse(c);
      }

      const ext = mimeTypeToExt(expense.receipt.mimeType);
      const archivePath = buildReceiptArchivePath(expense, ext, usedPaths);
      receiptPathsByExpenseId.set(expense.id, archivePath);
      receiptEntries.push({
        name: archivePath,
        data: bytes,
        compress: false,
        modifiedAt: new Date(expense.receipt.createdAt),
      });
    }

    const scopeStr = String(scope.value);
    const scopeLabel = scope.value === 'all' ? 'All Time' : scopeStr;
    const summaryCsv = buildTaxSummaryCsv(
      scopeLabel,
      summary,
      receiptEntries.length,
      irsRate.value,
    );
    const shiftsCsv = buildShiftsCsv(shifts);
    const expensesCsv = buildExpensesCsv(expenses, receiptPathsByExpenseId);

    const zipEntries: ZipEntryInput[] = [
      {
        name: `hivedocket-tax-summary-${scopeStr}.csv`,
        data: TEXT_ENCODER.encode(summaryCsv),
        compress: true,
        modifiedAt: now,
      },
      {
        name: `hivedocket-shifts-${scopeStr}.csv`,
        data: TEXT_ENCODER.encode(shiftsCsv),
        compress: true,
        modifiedAt: now,
      },
      {
        name: `hivedocket-expenses-${scopeStr}.csv`,
        data: TEXT_ENCODER.encode(expensesCsv),
        compress: true,
        modifiedAt: now,
      },
      ...receiptEntries,
    ];

    if (missingLines.length > 0) {
      const note = [
        'One or more receipt files recorded in HiveDocket were missing from disk during export:',
        '',
        ...missingLines,
        '',
      ].join('\n');
      zipEntries.push({
        name: 'missing-receipts.txt',
        data: TEXT_ENCODER.encode(note),
        compress: true,
        modifiedAt: now,
      });
    }

    let zipBytes: Uint8Array;
    try {
      zipBytes = createZipArchive(zipEntries, MAX_TAX_PACKET_BYTES);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('exceeds maximum')) {
        return packetTooLargeResponse(c);
      }
      throw err;
    }

    deps.logger.info(
      'export',
      `Exported tax packet ZIP (scope=${scopeStr}, shifts=${shifts.length}, expenses=${expenses.length}, receipts=${receiptEntries.length}, missing=${missingLines.length})`,
    );

    return c.body(new Uint8Array(zipBytes), 200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="hivedocket-tax-packet-${scopeStr}.zip"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
  });

  return routes;
}

function packetTooLargeResponse(c: {
  json: (body: unknown, status: 413) => Response;
}): Response {
  return c.json(
    {
      error: 'PAYLOAD_TOO_LARGE',
      message:
        'Tax packet exceeds 100 MB limit; export CSVs separately or filter by a single year.',
    },
    413,
  );
}

function parseTaxScope(
  raw: string | undefined,
  now: Date,
): { ok: true; value: TaxExportScope } | { ok: false; message: string } {
  const trimmed = (raw ?? '').trim().toLowerCase();
  if (trimmed.length === 0) {
    return { ok: true, value: now.getUTCFullYear() };
  }
  if (trimmed === 'all') {
    return { ok: true, value: 'all' };
  }
  if (!/^\d{4}$/.test(trimmed)) {
    return {
      ok: false,
      message: 'Invalid "year" (expected YYYY or "all")',
    };
  }
  const year = Number(trimmed);
  if (year < MIN_TAX_YEAR || year > MAX_TAX_YEAR) {
    return {
      ok: false,
      message: `Invalid "year" (expected ${MIN_TAX_YEAR}..${MAX_TAX_YEAR} or "all")`,
    };
  }
  return { ok: true, value: year };
}

function parseIrsRateCents(
  raw: string | undefined,
): { ok: true; value: number } | { ok: false; message: string } {
  const trimmed = (raw ?? '').trim();
  if (trimmed.length === 0) {
    return { ok: true, value: DEFAULT_IRS_RATE_CENTS };
  }
  if (!/^\d+$/.test(trimmed)) {
    return {
      ok: false,
      message: 'Invalid "irsRateCents" (expected integer 1..500)',
    };
  }
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < 1 || value > 500) {
    return {
      ok: false,
      message: 'Invalid "irsRateCents" (expected integer 1..500)',
    };
  }
  return { ok: true, value };
}

function scopeToDateRange(scope: TaxExportScope): ListFilterOptions {
  if (scope === 'all') {
    return {};
  }
  return {
    fromDate: `${scope}-01-01`,
    toDate: `${scope}-12-31`,
  };
}
