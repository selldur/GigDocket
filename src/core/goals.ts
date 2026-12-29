import type { GoalProgress } from './types.js';

/**
 * Computes integer-cent progress toward an earnings goal target.
 * Returns `null` when the target is unset, non-positive, or non-finite.
 */
export function computeGoalProgress(
  currentCents: number,
  targetCents: number | null,
): GoalProgress | null {
  if (
    targetCents === null ||
    !Number.isFinite(targetCents) ||
    targetCents <= 0 ||
    !Number.isFinite(currentCents)
  ) {
    return null;
  }

  const safeTarget = Math.round(targetCents);
  if (safeTarget <= 0) {
    return null;
  }

  const safeCurrent = Math.round(currentCents);
  const rawPercent = Math.max(0, Math.round((safeCurrent / safeTarget) * 100));
  const barPercent = Math.min(100, rawPercent);
  const reached = safeCurrent >= safeTarget;

  return {
    currentCents: safeCurrent,
    targetCents: safeTarget,
    rawPercent,
    barPercent,
    remainingCents: reached ? 0 : safeTarget - safeCurrent,
    overCents: reached ? safeCurrent - safeTarget : 0,
    reached,
  };
}
