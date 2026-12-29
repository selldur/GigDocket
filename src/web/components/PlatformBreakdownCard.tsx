import { useMemo, useState } from 'react';
import type { PlatformBreakdownItem } from '../api/types.js';
import { formatCents, formatMiles } from '../utils/format.js';

type PlatformSortKey = 'total' | 'hourly' | 'mile';

interface PlatformBreakdownCardProps {
  readonly platforms: readonly PlatformBreakdownItem[];
}

/** Displays per-platform earnings, shift count, tip %, $/hr, and $/mi with instant sorting. */
export function PlatformBreakdownCard({
  platforms,
}: PlatformBreakdownCardProps) {
  const [sortKey, setSortKey] = useState<PlatformSortKey>('total');

  const sorted = useMemo(() => {
    const copy = [...platforms];
    copy.sort((a, b) => comparePlatforms(a, b, sortKey));
    return copy;
  }, [platforms, sortKey]);

  if (platforms.length === 0) {
    return null;
  }

  const maxValue = sorted.reduce((max, item) => {
    const val = metricValue(item, sortKey);
    return val !== null && val > max ? val : max;
  }, 0);

  return (
    <section className="surface" aria-label="Platform Breakdown">
      <div className="insights-header">
        <div>
          <div className="row-title">Platform Breakdown</div>
          <div className="row-sub tabular">
            Gross + Tips · {platforms.length}{' '}
            {platforms.length === 1 ? 'platform' : 'platforms'}
          </div>
        </div>

        <div className="insights-chips" role="group" aria-label="Sort Platforms">
          {(
            [
              { key: 'total', label: 'Total' },
              { key: 'hourly', label: '$/hr' },
              { key: 'mile', label: '$/mi' },
            ] as const
          ).map(({ key, label }) => (
            <button
              key={key}
              type="button"
              className={`insights-chip ${sortKey === key ? 'active' : ''}`}
              aria-pressed={sortKey === key}
              onClick={() => setSortKey(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="platform-list">
        {sorted.map((item) => {
          const val = metricValue(item, sortKey);
          const pct =
            val !== null && val > 0 && maxValue > 0
              ? Math.max(8, Math.round((val / maxValue) * 100))
              : 0;

          const secondaryParts = buildSecondaryMetrics(item, sortKey);
          const metaParts = [
            `${item.shiftCount} ${item.shiftCount === 1 ? 'shift' : 'shifts'}`,
          ];
          if (item.tipRatioPercent !== null) {
            metaParts.push(`${item.tipRatioPercent.toFixed(0)}% tips`);
          }

          return (
            <div className="platform-row" key={item.platform}>
              <div className="platform-row-top">
                <div className="platform-name-group">
                  <span className="row-title">{item.platform}</span>
                  <span className="row-sub tabular">
                    {metaParts.join(' · ')}
                  </span>
                </div>
                <span className="platform-primary tabular">
                  {formatPrimaryMetric(item, sortKey)}
                </span>
              </div>
              <div className="platform-bar-track" aria-hidden="true">
                <div
                  className="platform-bar-fill"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <div className="row-sub tabular">{secondaryParts.join(' · ')}</div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function comparePlatforms(
  a: PlatformBreakdownItem,
  b: PlatformBreakdownItem,
  sortKey: PlatformSortKey,
): number {
  if (sortKey === 'hourly' || sortKey === 'mile') {
    const av = sortKey === 'hourly' ? a.dollarsPerHour : a.dollarsPerMile;
    const bv = sortKey === 'hourly' ? b.dollarsPerHour : b.dollarsPerMile;
    if (av === null && bv === null) return b.totalIncomeCents - a.totalIncomeCents;
    if (av === null) return 1;
    if (bv === null) return -1;
    return bv - av || b.totalIncomeCents - a.totalIncomeCents;
  }
  return (
    b.totalIncomeCents - a.totalIncomeCents ||
    b.shiftCount - a.shiftCount ||
    a.platform.localeCompare(b.platform)
  );
}

function metricValue(
  item: PlatformBreakdownItem,
  sortKey: PlatformSortKey,
): number | null {
  if (sortKey === 'hourly') return item.dollarsPerHour;
  if (sortKey === 'mile') return item.dollarsPerMile;
  return item.totalIncomeCents;
}

function formatPrimaryMetric(
  item: PlatformBreakdownItem,
  sortKey: PlatformSortKey,
): string {
  if (sortKey === 'hourly') {
    return item.dollarsPerHour !== null
      ? `${formatCents(Math.round(item.dollarsPerHour * 100))}/hr`
      : '—';
  }
  if (sortKey === 'mile') {
    return item.dollarsPerMile !== null
      ? `${formatCents(Math.round(item.dollarsPerMile * 100))}/mi`
      : '—';
  }
  return formatCents(item.totalIncomeCents);
}

function buildSecondaryMetrics(
  item: PlatformBreakdownItem,
  sortKey: PlatformSortKey,
): string[] {
  const parts: string[] = [];
  if (sortKey !== 'total') {
    parts.push(`${formatCents(item.totalIncomeCents)} total`);
  }
  if (sortKey !== 'hourly') {
    parts.push(
      item.dollarsPerHour !== null
        ? `${formatCents(Math.round(item.dollarsPerHour * 100))}/hr`
        : '—/hr',
    );
  }
  if (sortKey !== 'mile') {
    parts.push(
      item.dollarsPerMile !== null
        ? `${formatCents(Math.round(item.dollarsPerMile * 100))}/mi`
        : '—/mi',
    );
  }
  parts.push(`${formatMiles(item.totalMiles)} mi`);
  return parts;
}
