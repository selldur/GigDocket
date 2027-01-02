interface HexGoalRingProps {
  readonly label: string;
  readonly barPercent: number;
  readonly rawPercent: number;
  readonly reached: boolean;
}

const OUTER_HEX_PATH =
  'M 70.0 15.3 Q 73.9 15.3 77.9 17.6 L 111.5 36.9 Q 119.4 41.5 119.4 50.6 L 119.4 89.4 Q 119.4 98.5 111.5 103.1 L 77.9 122.4 Q 70.0 127.0 62.1 122.4 L 28.5 103.1 Q 20.6 98.5 20.6 89.4 L 20.6 50.6 Q 20.6 41.5 28.5 36.9 L 62.1 17.6 Q 66.1 15.3 70.0 15.3';

const INNER_HEX_PATH =
  'M 70.0 26.3 Q 73.2 26.3 76.3 28.1 L 103.1 43.6 Q 109.4 47.3 109.4 54.5 L 109.4 85.5 Q 109.4 92.8 103.1 96.4 L 76.3 111.9 Q 70.0 115.5 63.7 111.9 L 36.9 96.4 Q 30.6 92.8 30.6 85.5 L 30.6 54.5 Q 30.6 47.3 36.9 43.6 L 63.7 28.1 Q 66.8 26.3 70.0 26.3';

/**
 * Concentric double rounded-hexagon progress ring shared by both Daily
 * (`DAILY GOAL`) and Weekly (`WEEKLY GOAL`) cards. Transitions smoothly to
 * emerald when reached and honors `prefers-reduced-motion` via CSS.
 */
export function HexGoalRing({
  label,
  barPercent,
  rawPercent,
  reached,
}: HexGoalRingProps) {
  const clamped = Math.max(0, Math.min(100, barPercent));
  const strokeColor = reached ? 'var(--positive)' : 'var(--accent)';
  const innerStrokeColor = reached ? 'var(--positive-text)' : 'var(--accent-fill)';
  const progressClass = reached ? 'hex-goal-progress reached' : 'hex-goal-progress';
  const ariaLabel = `${label} ${rawPercent}% complete`;

  return (
    <div
      className="hex-goal-ring"
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
    >
      <svg viewBox="0 0 140 140" fill="none" aria-hidden="true">
        {/* Outer & inner rounded-hexagon tracks */}
        <path
          d={OUTER_HEX_PATH}
          stroke="var(--ring-track)"
          strokeWidth="9.5"
          strokeLinecap="round"
        />
        <path
          d={INNER_HEX_PATH}
          stroke="var(--ring-inner-track)"
          strokeWidth="2.8"
          strokeLinecap="round"
        />

        {/* Synced clockwise progress arcs starting at 12 o'clock */}
        <path
          className={progressClass}
          d={OUTER_HEX_PATH}
          pathLength={100}
          stroke={strokeColor}
          strokeWidth="9.5"
          strokeLinecap="round"
          strokeDasharray="100"
          strokeDashoffset={100 - clamped}
        />
        <path
          className={progressClass}
          d={INNER_HEX_PATH}
          pathLength={100}
          stroke={innerStrokeColor}
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeDasharray="100"
          strokeDashoffset={100 - clamped}
        />

        {/* Two-pin S-curve route emblem centered above the percentage readout */}
        <g
          transform="translate(70, 48) scale(0.78)"
          fill="none"
          stroke={strokeColor}
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M-11.5 -3.5 C-15.1 -3.5 -17.5 -0.8 -17.5 2.4 C-17.5 6.8 -11.5 11.5 -11.5 11.5 C-11.5 11.5 -5.5 6.8 -5.5 2.4 C-5.5 -0.8 -7.9 -3.5 -11.5 -3.5 Z" />
          <circle cx="-11.5" cy="2.3" r="1.9" fill={strokeColor} stroke="none" />
          <path d="M-6.2 10.6 H2.5 C6.2 10.6 6.2 5.4 2.2 5.4 H-1 C-4.8 5.4 -4.8 0.4 -1.2 0.4 H6.4" />
          <path d="M11.8 -12 C8.8 -12 6.8 -9.7 6.8 -7.1 C6.8 -3.4 11.8 0.6 11.8 0.6 C11.8 0.6 16.8 -3.4 16.8 -7.1 C16.8 -9.7 14.8 -12 11.8 -12 Z" />
          <circle cx="11.8" cy="-7.2" r="1.6" fill={strokeColor} stroke="none" />
        </g>

        {/* SixCell Labs bee flying outward away from the upper-right hex edge */}
        <g transform="translate(106, 33) rotate(36) scale(0.72)">
          <g fill="var(--bee-ink)">
            <ellipse cx="0" cy="4.2" rx="10" ry="14.6" />
            <ellipse cx="-10.5" cy="-4.5" rx="10.4" ry="6.2" transform="rotate(24 -10.5 -4.5)" />
            <ellipse cx="-9.5" cy="1.8" rx="7.9" ry="4.5" transform="rotate(6 -9.5 1.8)" />
            <ellipse cx="10.5" cy="-4.5" rx="10.4" ry="6.2" transform="rotate(-24 10.5 -4.5)" />
            <ellipse cx="9.5" cy="1.8" rx="7.9" ry="4.5" transform="rotate(-6 9.5 1.8)" />
            <circle cx="0" cy="-9.5" r="7.2" />
          </g>
          <path d="M-3 -3.5 C-10.5 -10.5 -18.5 -8.5 -19 -2.5 C-19.3 0.8 -13.5 1.8 -3 -1.2 Z" fill="var(--bee-wing)" />
          <path d="M-3.5 -0.2 C-10 0.2 -15 2.5 -14.2 5.4 C-13.6 7.4 -9 6.2 -3.2 2.4 Z" fill="var(--bee-wing)" fillOpacity="0.9" />
          <path d="M3 -3.5 C10.5 -10.5 18.5 -8.5 19 -2.5 C19.3 0.8 13.5 1.8 3 -1.2 Z" fill="var(--bee-wing)" />
          <path d="M3.5 -0.2 C10 0.2 15 2.5 14.2 5.4 C13.6 7.4 9 6.2 3.2 2.4 Z" fill="var(--bee-wing)" fillOpacity="0.9" />
          <path d="M0 -3 C5.8 -3 7.8 3.2 6.8 9.2 C5.8 14.6 2.8 17.6 0 18.8 C-2.8 17.6 -5.8 14.6 -6.8 9.2 C-7.8 3.2 -5.8 -3 0 -3 Z" fill="var(--accent-bright)" />
          <rect x="-7.6" y="1.6" width="15.2" height="3.2" fill="var(--bee-ink)" />
          <rect x="-7.2" y="8.4" width="14.4" height="3.2" fill="var(--bee-ink)" />
          <circle cx="0" cy="-9.2" r="4.8" fill="var(--accent-bright)" />
          <path d="M-2.2 -13.2 C-3.2 -16.8 -5.4 -18.2 -6.8 -18.2" fill="none" stroke="var(--accent-bright)" strokeWidth="1.9" strokeLinecap="round" />
          <path d="M2.2 -13.2 C3.2 -16.8 5.4 -18.2 6.8 -18.2" fill="none" stroke="var(--accent-bright)" strokeWidth="1.9" strokeLinecap="round" />
        </g>
      </svg>

      <div className="hex-goal-center">
        <span className={`hex-goal-pct tabular ${reached ? 'reached' : ''}`}>
          {rawPercent}%
        </span>
        <span className="hex-goal-sub">{label}</span>
      </div>
    </div>
  );
}
