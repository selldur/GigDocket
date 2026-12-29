import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type { TaxExportScope, TaxYearPreview } from '../api/types.js';
import {
  computeIrsDeductionCents,
  formatCents,
  formatMiles,
} from '../utils/format.js';
import { DownloadIcon } from './Icons.js';

type BusyTarget = 'packet' | 'shifts' | 'expenses' | null;

interface TaxExportCardProps {
  readonly refreshToken: number;
  readonly irsRateCents: number;
  readonly hasPrimaryActionAbove: boolean;
  readonly onShowToast: (message: string) => void;
  readonly embedded?: boolean;
}

/**
 * Compact Tax Year Export card for CSV downloads and full Tax Packet ZIPs.
 * When `embedded` is true, renders cleanly inside a collapsible row.
 */
export function TaxExportCard({
  refreshToken,
  irsRateCents,
  hasPrimaryActionAbove,
  onShowToast,
  embedded = false,
}: TaxExportCardProps) {
  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<TaxExportScope>(currentYear);
  const [preview, setPreview] = useState<TaxYearPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyTarget, setBusyTarget] = useState<BusyTarget>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const loadPreview = useCallback(async (year: TaxExportScope) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getTaxExportPreview(year);
      setPreview(res.preview);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to load tax-year preview.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    api
      .getTaxExportPreview(selectedYear)
      .then((res) => {
        if (!cancelled) {
          setPreview(res.preview);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof ApiError
              ? err.message
              : 'Unable to load tax-year preview.',
          );
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedYear, refreshToken]);

  const yearOptions = useMemo(() => {
    const years = new Set<number>([currentYear]);
    if (typeof selectedYear === 'number') {
      years.add(selectedYear);
    }
    for (const yr of preview?.availableYears ?? []) {
      years.add(yr);
    }
    return [...years].sort((a, b) => b - a);
  }, [currentYear, selectedYear, preview?.availableYears]);

  const scopeLabel =
    selectedYear === 'all' ? 'All Time' : String(selectedYear);
  const isEmpty =
    preview !== null &&
    preview.summary.shiftCount === 0 &&
    preview.summary.expenseCount === 0;
  const actionsDisabled = loading || preview === null || isEmpty || busyTarget !== null;

  const estIrsCents = preview
    ? computeIrsDeductionCents(preview.summary.totalMiles, irsRateCents)
    : 0;
  const zipSizeSuffix =
    preview && preview.receiptTotalBytes > 0
      ? ` · ~${formatApproxBytes(preview.receiptTotalBytes)}`
      : '';

  async function handleDownload(target: Exclude<BusyTarget, null>) {
    setBusyTarget(target);
    setDownloadError(null);
    try {
      const result =
        target === 'packet'
          ? await api.downloadTaxPacket(selectedYear, irsRateCents)
          : await api.downloadTaxCsv(target, selectedYear);

      triggerBlobDownload(result.blob, result.filename);
      onShowToast(`Saved ${result.filename}`);
    } catch (err) {
      setDownloadError(
        err instanceof ApiError
          ? err.message
          : 'Export failed. Please try again.',
      );
    } finally {
      setBusyTarget(null);
    }
  }

  const content = (
    <>
      <div className="export-header">
        <div>
          <div className="row-title">
            {embedded ? 'Tax Year' : 'Tax Export'}
          </div>
          <div className="row-sub">Bookkeeping CSVs &amp; receipt archive</div>
        </div>
        <select
          className="export-year-select"
          aria-label="Tax Year"
          value={String(selectedYear)}
          onChange={(e) => {
            const raw = e.target.value;
            setDownloadError(null);
            setSelectedYear(raw === 'all' ? 'all' : Number(raw));
          }}
        >
          {yearOptions.map((yr) => (
            <option key={yr} value={String(yr)}>
              {yr}
            </option>
          ))}
          <option value="all">All Time</option>
        </select>
      </div>

      <div className="export-preview" aria-live="polite">
        {loading && (
          <div className="row-sub">Loading {scopeLabel} tax totals…</div>
        )}
        {!loading && error && (
          <div className="export-preview-error">
            <div className="error-banner" role="alert">
              {error}
            </div>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void loadPreview(selectedYear)}
            >
              Retry
            </button>
          </div>
        )}
        {!loading && !error && preview && isEmpty && (
          <div className="row-sub">
            No shifts or expenses logged for {scopeLabel} yet.
          </div>
        )}
        {!loading && !error && preview && !isEmpty && (
          <>
            <div className="export-preview-top">
              <span className="export-preview-title">{scopeLabel} Preview</span>
              <span className="row-sub tabular">
                {preview.summary.shiftCount}{' '}
                {preview.summary.shiftCount === 1 ? 'shift' : 'shifts'} ·{' '}
                {preview.summary.expenseCount}{' '}
                {preview.summary.expenseCount === 1 ? 'expense' : 'expenses'} ·{' '}
                {preview.receiptCount}{' '}
                {preview.receiptCount === 1 ? 'receipt' : 'receipts'}
              </span>
            </div>
            <div className="row-sub tabular">
              {formatMiles(preview.summary.totalMiles)} mi ·{' '}
              {formatCents(preview.summary.totalIncomeCents)} income ·{' '}
              {formatCents(preview.summary.expensesCents)} expenses · Est. IRS{' '}
              {formatCents(estIrsCents)}
            </div>
          </>
        )}
      </div>

      {downloadError && (
        <div
          className="error-banner"
          role="alert"
          style={{ marginTop: 10 }}
        >
          {downloadError}
        </div>
      )}

      <div className="export-actions">
        <button
          type="button"
          className={`${hasPrimaryActionAbove ? 'btn-secondary' : 'btn-primary'} btn-block`}
          disabled={actionsDisabled}
          onClick={() => void handleDownload('packet')}
        >
          <DownloadIcon />
          <span>
            {busyTarget === 'packet'
              ? 'Preparing…'
              : `Download Tax Packet (.zip${zipSizeSuffix})`}
          </span>
        </button>

        <div className="export-csv-grid">
          <button
            type="button"
            className="btn-secondary"
            disabled={actionsDisabled}
            onClick={() => void handleDownload('shifts')}
          >
            <DownloadIcon />
            <span>{busyTarget === 'shifts' ? 'Preparing…' : 'Shifts CSV'}</span>
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={actionsDisabled}
            onClick={() => void handleDownload('expenses')}
          >
            <DownloadIcon />
            <span>
              {busyTarget === 'expenses' ? 'Preparing…' : 'Expenses CSV'}
            </span>
          </button>
        </div>
      </div>

      <div className="export-footnote">
        {isEmpty
          ? 'Log shifts or expenses in this year to enable downloads.'
          : 'ZIP includes Summary CSV, Shifts CSV, Expenses CSV, and all attached receipts.'}
      </div>
    </>
  );

  if (embedded) {
    return <div>{content}</div>;
  }

  return (
    <section className="surface" aria-label="Tax Export">
      {content}
    </section>
  );
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function formatApproxBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  const kb = Math.max(1, Math.round(bytes / 1024));
  return `${kb} KB`;
}
