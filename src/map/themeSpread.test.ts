import { describe, expect, it } from 'vitest';
import { at } from '../lib/sketch/testGeo';
import { reachFrom, spreadRadiusM } from './themeSpread';

describe('the spread from dark to white', () => {
  it('starts at the lot, only ever grows, and has passed the furthest ground, soft edge and all, by the end', () => {
    expect(spreadRadiusM(500, 0)).toBe(0);
    const radii = [0, 0.25, 0.5, 0.75, 1].map((t) => spreadRadiusM(500, t));
    expect([...radii].sort((a, b) => a - b)).toEqual(radii);
    expect(radii[4] * (1 - 0.12)).toBeCloseTo(500, 6);
    expect(spreadRadiusM(500, 1.4)).toBe(radii[4]);
  });

  it('measures to the furthest corner on screen', () => {
    expect(reachFrom(at(0, 0), [at(30, 40), at(-10, 0), at(0, 20), at(5, 5)])).toBeCloseTo(50, 1);
  });
});
