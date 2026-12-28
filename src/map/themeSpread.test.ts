import { describe, expect, it } from 'vitest';
import { at } from '../lib/sketch/testGeo';
import { blockPx, frontAt, reachFrom, screenToMetres } from './themeSpread';

describe('the spread from dark to white', () => {
  it('starts at the lot, only ever grows, and has cleared the slowest block in the furthest corner by the end', () => {
    expect(frontAt(0)).toBeLessThan(0);
    const fronts = [0, 0.25, 0.5, 0.75, 1].map(frontAt);
    expect([...fronts].sort((a, b) => a - b)).toEqual(fronts);
    // A share of 1 away, held back by all its luck, then through its own tones.
    expect(fronts[4]).toBeCloseTo(1 + 0.3 + 0.3, 6);
    expect(frontAt(1.4)).toBe(fronts[4]);
  });

  it('makes blocks that read as pixels on a phone, a tablet and a desktop', () => {
    expect([blockPx(390, 760), blockPx(820, 1180), blockPx(1440, 900)]).toEqual([26, 41, 45]);
  });

  it('measures to the furthest corner on screen', () => {
    expect(reachFrom(at(0, 0), [at(30, 40), at(-10, 0), at(0, 20), at(5, 5)])).toBeCloseTo(50, 1);
  });

  it('finds the ground under a place on screen, in perspective', () => {
    const perM = 0.01;
    // Columns, as the graphics card takes them.
    const m = [2, 0.3, 0, 0.1, -0.2, 1.5, 0, 0.6, 0, 0, 1, 0, 0.4, -0.1, 0, 1];
    const [x, y] = [12, -30];
    const clip = [0, 1, 3].map((row) => m[row] * x * perM + m[4 + row] * y * perM + m[12 + row]);
    const [sx, sy] = [clip[0] / clip[2], clip[1] / clip[2]];
    const back = screenToMetres(m, perM);
    const [gx, gy, gw] = [0, 1, 2].map((row) => back[row] * sx + back[3 + row] * sy + back[6 + row]);
    expect(gx / gw).toBeCloseTo(x, 6);
    expect(gy / gw).toBeCloseTo(y, 6);
  });
});
