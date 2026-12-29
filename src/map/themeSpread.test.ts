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

  it('fills each square with the new ground over the old map, then lets the new map through', () => {
    expect(squareAt(0)).toEqual({ over: 'old', solid: 0 });
    expect(squareAt(0.2).over).toBe('old');
    expect(squareAt(0.2).solid).toBeGreaterThan(squareAt(0.1).solid);
    expect(squareAt(0.5)).toEqual({ over: 'new', solid: 1 });
    expect(squareAt(0.8).solid).toBeLessThan(squareAt(0.6).solid);
    expect(squareAt(1).solid).toBeCloseTo(0, 6);
  });

  it('makes squares that read as pixels on a phone, a tablet and a desktop', () => {
    expect([blockPx(390, 760), blockPx(820, 1180), blockPx(1440, 900)]).toEqual([11, 18, 20]);
  });
});
