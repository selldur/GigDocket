import { useId, useState } from 'react';
import type { WeekStartDay } from '../api/types.js';
import {
  daysAgoIsoDate,
  startOfMonthIsoDate,
  startOfWeekIsoDate,
  startOfYearIsoDate,
  todayIsoDate,
} from '../utils/format.js';
import { FilterIcon, SearchIcon } from './Icons.js';

/** Option entry rendered in the Platform or Category select dropdown. */
export interface FilterSelectOption {
  readonly label: string;
  readonly value: string;
}

interface HistoryFilterBarProps {
  readonly searchValue: string;
  readonly searchPlaceholder: string;
  readonly searchLabel: string;
  readonly selectLabel: string;
  readonly selectAllLabel: string;
  readonly selectValue: string;
  readonly selectOptions: readonly FilterSelectOption[];
  readonly fromDate: string;
  readonly toDate: string;
  readonly dateError: string | null;
  readonly hasActiveFilters: boolean;
  readonly totalCount: number;
  readonly matchNounSingular: string;
  readonly matchNounPlural: string;
  readonly totalsSummaryText: string | null;
  readonly totalsTone?: 'positive' | 'negative';
  readonly totalsNote?: string | null;
  readonly weekStartDay?: WeekStartDay;
  readonly onSearchChange: (next: string) => void;
  readonly onSelectChange: (next: string) => void;
  readonly onFromDateChange: (next: string) => void;
  readonly onToDateChange: (next: string) => void;
  readonly onApplyDatePreset: (from: string, to: string) => void;
  readonly onClearAll: () => void;
}

type DatePresetKey = 'week' | '30d' | 'month' | 'ytd';

const DATE_PRESETS: readonly { readonly key: DatePresetKey; readonly label: string }[] = [
  { key: 'week', label: 'Week' },
  { key: '30d', label: '30D' },
  { key: 'month', label: 'Month' },
  { key: 'ytd', label: 'YTD' },
];

/** Compact, collapsible search and filter bar shared by Shifts and Expenses history. */
export function HistoryFilterBar({
  searchValue,
  searchPlaceholder,
  searchLabel,
  selectLabel,
  selectAllLabel,
  selectValue,
  selectOptions,
  fromDate,
  toDate,
  dateError,
  hasActiveFilters,
  totalCount,
  matchNounSingular,
  matchNounPlural,
  totalsSummaryText,
  totalsTone,
  totalsNote,
  weekStartDay = 'mon',
  onSearchChange,
  onSelectChange,
  onFromDateChange,
  onToDateChange,
  onApplyDatePreset,
  onClearAll,
}: HistoryFilterBarProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const baseId = useId();
  const drawerId = `${baseId}-drawer`;
  const searchId = `${baseId}-search`;
  const selectId = `${baseId}-select`;
  const fromId = `${baseId}-from`;
  const toId = `${baseId}-to`;

  const drawerFilterCount =
    (selectValue ? 1 : 0) + (fromDate ? 1 : 0) + (toDate ? 1 : 0);

  const activePreset = resolveActivePreset(fromDate, toDate, weekStartDay);

  return (
    <section className="surface history-filter-card" aria-label={searchLabel}>
      <div className="history-search-row">
        <div className="history-search-wrap">
          <span className="history-search-icon" aria-hidden="true">
            <SearchIcon />
          </span>
          <input
            id={searchId}
            className="history-search-input"
            type="search"
            maxLength={100}
            autoComplete="off"
            aria-label={searchLabel}
            placeholder={searchPlaceholder}
            value={searchValue}
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </div>

        <button
          type="button"
          className={`history-filter-toggle ${drawerFilterCount > 0 || drawerOpen ? 'active' : ''}`}
          aria-expanded={drawerOpen}
          aria-controls={drawerId}
          onClick={() => setDrawerOpen((prev) => !prev)}
        >
          <FilterIcon />
          <span>
            {drawerFilterCount > 0 ? `Filters (${drawerFilterCount})` : 'Filters'}
          </span>
        </button>

        {hasActiveFilters && (
          <button
            type="button"
            className="btn-ghost history-clear-btn"
            onClick={onClearAll}
          >
            Clear
          </button>
        )}
      </div>

      {drawerOpen && (
        <div id={drawerId} className="history-filter-drawer">
          <div className="history-preset-row" role="group" aria-label="Quick date presets">
            {DATE_PRESETS.map((preset) => (
              <button
                key={preset.key}
                type="button"
                aria-pressed={activePreset === preset.key}
                className={`history-preset-btn ${activePreset === preset.key ? 'active' : ''}`}
                onClick={() => {
                  const range = getPresetRange(preset.key, weekStartDay);
                  onApplyDatePreset(range.from, range.to);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="history-filter-grid">
            <div className="field">
              <label htmlFor={selectId}>{selectLabel}</label>
              <select
                id={selectId}
                value={selectValue}
                onChange={(e) => onSelectChange(e.target.value)}
              >
                <option value="">{selectAllLabel}</option>
                {selectOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor={fromId}>From</label>
              <input
                id={fromId}
                type="date"
                value={fromDate}
                onChange={(e) => onFromDateChange(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor={toId}>To</label>
              <input
                id={toId}
                type="date"
                value={toDate}
                onChange={(e) => onToDateChange(e.target.value)}
              />
            </div>
          </div>

          {dateError && (
            <div className="error-banner" role="alert">
              {dateError}
            </div>
          )}
        </div>
      )}

      {hasActiveFilters && totalCount > 0 && totalsSummaryText && (
        <div className="history-totals-strip" aria-live="polite">
          <div className="history-totals-row">
            <span className="history-totals-count tabular">
              {totalCount} matching{' '}
              {totalCount === 1 ? matchNounSingular : matchNounPlural}
            </span>
            <span className={`history-totals-value tabular ${totalsTone ?? ''}`}>
              {totalsSummaryText}
            </span>
          </div>
          {totalsNote && <p className="history-totals-note">{totalsNote}</p>}
        </div>
      )}
    </section>
  );
}

function getPresetRange(
  preset: DatePresetKey,
  weekStartDay: WeekStartDay,
): { from: string; to: string } {
  const to = todayIsoDate();
  if (preset === 'week') return { from: startOfWeekIsoDate(weekStartDay), to };
  if (preset === '30d') return { from: daysAgoIsoDate(29), to };
  if (preset === 'month') return { from: startOfMonthIsoDate(), to };
  return { from: startOfYearIsoDate(), to };
}

function resolveActivePreset(
  fromDate: string,
  toDate: string,
  weekStartDay: WeekStartDay,
): DatePresetKey | null {
  if (!fromDate || !toDate) return null;
  for (const preset of DATE_PRESETS) {
    const range = getPresetRange(preset.key, weekStartDay);
    if (range.from === fromDate && range.to === toDate) {
      return preset.key;
    }
  }
  return null;
}
