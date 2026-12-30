import { describe, expect, it } from 'vitest';
import { shownAt } from './themeSpread';

const FARS = [0, 0.25, 0.5, 0.75, 1];

describe('the spread between dark and white', () => {
  it.each(['out', 'in'] as const)('shows none of the new map at the start and all of it by the end, going %s', (flow) => {
    for (const far of FARS) {
      expect(shownAt(far, 0, flow)).toBeCloseTo(0, 6);
      expect(shownAt(far, 1, flow)).toBeCloseTo(1, 6);
    }
  });

  it('grows out from the lot when it opens and closes in to it when it closes', () => {
    expect(shownAt(0.1, 0.5, 'out')).toBeGreaterThan(shownAt(0.9, 0.5, 'out'));
    expect(shownAt(0.1, 0.5, 'in')).toBeLessThan(shownAt(0.9, 0.5, 'in'));
  });

  it('has a gradient, not a hard edge', () => {
    const shown = Array.from({ length: 101 }, (_, i) => shownAt(i / 100, 0.5, 'out'));
    const steps = shown.slice(1).map((s, i) => shown[i] - s);
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...steps)).toBeLessThan(0.05);
  });
});
