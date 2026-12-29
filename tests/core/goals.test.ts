import { describe, expect, it } from 'vitest';
import { computeGoalProgress } from '../../src/core/goals.js';

describe('computeGoalProgress', () => {
  it('returns null for unset, zero, negative, or non-finite targets', () => {
    expect(computeGoalProgress(5000, null)).toBeNull();
    expect(computeGoalProgress(5000, 0)).toBeNull();
    expect(computeGoalProgress(5000, -1000)).toBeNull();
    expect(computeGoalProgress(5000, Number.NaN)).toBeNull();
    expect(computeGoalProgress(Number.POSITIVE_INFINITY, 10000)).toBeNull();
  });

  it('computes partial, zero, and negative net progress accurately', () => {
    expect(computeGoalProgress(0, 20000)).toEqual({
      currentCents: 0,
      targetCents: 20000,
      rawPercent: 0,
      barPercent: 0,
      remainingCents: 20000,
      overCents: 0,
      reached: false,
    });

    expect(computeGoalProgress(14250, 20000)).toEqual({
      currentCents: 14250,
      targetCents: 20000,
      rawPercent: 71,
      barPercent: 71,
      remainingCents: 5750,
      overCents: 0,
      reached: false,
    });

    expect(computeGoalProgress(-2500, 10000)).toEqual({
      currentCents: -2500,
      targetCents: 10000,
      rawPercent: 0,
      barPercent: 0,
      remainingCents: 12500,
      overCents: 0,
      reached: false,
    });
  });

  it('computes exact and exceeded target states with capped bar width', () => {
    expect(computeGoalProgress(20000, 20000)).toEqual({
      currentCents: 20000,
      targetCents: 20000,
      rawPercent: 100,
      barPercent: 100,
      remainingCents: 0,
      overCents: 0,
      reached: true,
    });

    expect(computeGoalProgress(25000, 20000)).toEqual({
      currentCents: 25000,
      targetCents: 20000,
      rawPercent: 125,
      barPercent: 100,
      remainingCents: 0,
      overCents: 5000,
      reached: true,
    });
  });
});
