interface HexGoalRingProps {
  readonly label: string;
  readonly barPercent: number;
  readonly rawPercent: number;
  readonly reached: boolean;
}

/**
 * Chamfered pointy-top hexagon progress ring shared by both Daily (`today`)
 * and Weekly (`week`) goal cards. Transitions smoothly to emerald when reached
 * and honors `prefers-reduced-motion` via CSS.
 */
export function HexGoalRing({
  label,
  barPercent,
  rawPercent,
  reached,
}: HexGoalRingProps) {
  const clamped = Math.max(0, Math.min(100, barPercent));
  const strokeColor = reached ? 'var(--positive)' : 'var(--accent)';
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
      <svg viewBox="0 0 100 100" fill="none" aria-hidden="true">
        {/* Subtle outer hex halo */}
        <path
          d="M50 5 L89 27.5 L89 72.5 L50 95 L11 72.5 L11 27.5 Z"
          stroke={reached ? 'var(--positive-soft)' : 'var(--accent-soft)'}
          strokeWidth="3"
          strokeLinejoin="round"
        />
        {/* Track hexagon */}
        <path
          d="M50 10 L84.6 30 L84.6 70 L50 90 L15.4 70 L15.4 30 Z"
          stroke="var(--surface-2)"
          strokeWidth="7.5"
          strokeLinejoin="round"
        />
        {/* Animated progress hexagon using normalized pathLength=100 */}
        <path
          className="hex-goal-progress"
          d="M50 10 L84.6 30 L84.6 70 L50 90 L15.4 70 L15.4 30 Z"
          pathLength={100}
          stroke={strokeColor}
          strokeWidth="7.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray="100"
          strokeDashoffset={100 - clamped}
        />
        {/* Micro route-pin accent centered cleanly above the percentage readout */}
        <path
          d="M44.5 25 C44.5 23.3 47 23.3 47 25 C47 26.3 45.8 27.5 45.8 27.5 C45.8 27.5 44.5 26.3 44.5 25 Z"
          fill={strokeColor}
        />
        <path
          d="M47 27.3 C49.5 27.9 51.5 25 53.5 25.7"
          stroke={strokeColor}
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeDasharray="1.8 1.8"
        />
        <circle cx="54.2" cy="25" r="1.4" fill={strokeColor} />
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
