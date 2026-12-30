import type { TabKey } from '../api/types.js';
import { ExpensesIcon, ShiftsIcon, TodayIcon } from './Icons.js';

interface FloatingTabBarProps {
  readonly activeTab: TabKey;
  readonly onSelectTab: (tab: TabKey) => void;
}

/**
 * Translucent iOS Floating Pill Tab Bar with SF-Symbols-style filled/outlined
 * tab icons.
 */
export function FloatingTabBar({
  activeTab,
  onSelectTab,
}: FloatingTabBarProps) {
  return (
    <nav className="floating-tab-wrap" aria-label="Primary Navigation">
      <div className="floating-tab-bar">
        <button
          type="button"
          className="tab-btn"
          aria-current={activeTab === 'today' ? 'page' : undefined}
          onClick={() => onSelectTab('today')}
        >
          <TodayIcon filled={activeTab === 'today'} />
          <span>Summary</span>
        </button>
        <button
          type="button"
          className="tab-btn"
          aria-current={activeTab === 'shifts' ? 'page' : undefined}
          onClick={() => onSelectTab('shifts')}
        >
          <ShiftsIcon filled={activeTab === 'shifts'} />
          <span>Shifts</span>
        </button>
        <button
          type="button"
          className="tab-btn"
          aria-current={activeTab === 'expenses' ? 'page' : undefined}
          onClick={() => onSelectTab('expenses')}
        >
          <ExpensesIcon filled={activeTab === 'expenses'} />
          <span>Expenses</span>
        </button>
      </div>
    </nav>
  );
}
