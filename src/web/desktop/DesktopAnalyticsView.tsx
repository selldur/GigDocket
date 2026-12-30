import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  computeBestTimeSlots,
  computeVehicleCostComparison,
} from '../../core/desktopInsights.js';
import { api, ApiError } from '../api/client.js';
import type { Expense, PeriodSummary, Shift } from '../api/types.js';
import { FuelEfficiencyCard } from '../components/FuelEfficiencyCard.js';
import { LoadErrorBox } from '../components/LoadErrorBox.js';
import { MonthlyTrendsCard } from '../components/MonthlyTrendsCard.js';
import { PlatformBreakdownCard } from '../components/PlatformBreakdownCard.js';
import { BestTimesMatrixCard } from './BestTimesMatrixCard.js';
import { VehicleCostComparisonCard } from './VehicleCostComparisonCard.js';

interface DesktopAnalyticsViewProps {
  readonly dateParams: { readonly from?: string; readonly to?: string };
  readonly refreshToken: number;
  readonly irsRateCents: number;
  readonly onChangeIrsRate: (rateCents: number) => void;
  readonly onOpenDiagnostics: () => void;
}

/** Wide Desktop Metrics Review combining Best Days/Hours $/hr & Vehicle Cost vs. IRS. */
export function DesktopAnalyticsView({
  dateParams,
  refreshToken,
  irsRateCents,
  onChangeIrsRate,
  onOpenDiagnostics,
}: DesktopAnalyticsViewProps) {
  const [summary, setSummary] = useState<PeriodSummary | null>(null);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sumRes, shiftRes, expRes] = await Promise.all([
        api.getSummary(dateParams),
        api.listShifts({ ...dateParams, limit: 500 }),
        api.listExpenses({ ...dateParams, limit: 500 }),
      ]);
      setSummary(sumRes.summary);
      setShifts(shiftRes.shifts);
      setExpenses(expRes.expenses);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load analytics.');
    } finally {
      setLoading(false);
    }
  }, [dateParams]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshToken]);

  const bestTimes = useMemo(() => computeBestTimeSlots(shifts), [shifts]);
  const costComparison = useMemo(
    () => computeVehicleCostComparison(summary?.totalMiles ?? 0, expenses, irsRateCents),
    [summary, expenses, irsRateCents],
  );

  if (loading && !summary) {
    return (
      <section className="surface state-box">
        <p className="muted" style={{ margin: 0 }}>Loading analytics…</p>
      </section>
    );
  }

  if (error) {
    return (
      <LoadErrorBox
        message={error}
        onRetry={() => void loadData()}
        onOpenDiagnostics={onOpenDiagnostics}
      />
    );
  }

  if (!summary) return null;

  return (
    <>
      <div className="desk-2col">
        <BestTimesMatrixCard data={bestTimes} />
        <VehicleCostComparisonCard
          data={costComparison}
          onChangeIrsRate={onChangeIrsRate}
        />
      </div>

      <div className="desk-2col">
        <PlatformBreakdownCard platforms={summary.platforms} />
        <FuelEfficiencyCard fuel={summary.fuel} />
      </div>

      <MonthlyTrendsCard refreshToken={refreshToken} onOpenDiagnostics={onOpenDiagnostics} />
    </>
  );
}
