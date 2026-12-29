import { describe, expect, it } from 'vitest';
import { ageOf, blockPx, squareAt } from './themeSpread';

describe('the wave of squares between dark and white', () => {
  it.each(['out', 'in'] as const)('has not begun at the start and has cleared every square by the end, flowing %s', (flow) => {
    for (const far of [0, 0.5, 1]) for (const luck of [0, 1]) {
      expect(ageOf(0, far, luck, flow)).toBeLessThanOrEqual(0);
      expect(ageOf(1, far, luck, flow)).toBeGreaterThanOrEqual(1 - 1e-9);
    }
  });

  it('flows out from the lot when it opens and in to the lot when it closes', () => {
    expect(ageOf(0.5, 0.1, 0.5, 'out')).toBeGreaterThan(ageOf(0.5, 0.9, 0.5, 'out'));
    expect(ageOf(0.5, 0.1, 0.5, 'in')).toBeLessThan(ageOf(0.5, 0.9, 0.5, 'in'));
  });

  it('grows each square over the old map, then shrinks it off the new one', () => {
    expect(squareAt(0.1)).toEqual({ old: true, size: 0 });
    expect(squareAt(0.4).old).toBe(true);
    expect(squareAt(0.4).size).toBeCloseTo(0.5, 6);
    expect(squareAt(0.55).old).toBe(false);
    expect(squareAt(0.55).size).toBeCloseTo(1, 6);
    expect(squareAt(1)).toEqual({ old: false, size: 0 });
  });

  it('makes squares that read as pixels on a phone, a tablet and a desktop', () => {
    expect([blockPx(390, 760), blockPx(820, 1180), blockPx(1440, 900)]).toEqual([26, 41, 45]);
  });
});
