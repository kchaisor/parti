import { describe, expect, it } from 'vitest';
import type { Position } from '../geo';
import { insideRing, selfIntersects, triangulate } from './clip';
import { polygonAreaM2 } from './measure';
import { builtAreaM2, cutoutsOf, isNotch, loopsIn, openingAt, openingFrame, openingSize, pierced, wallsIn, type Box, type Opening } from './openings';
import { pushPullEdge } from './pushPull';
import { localProjector, type Metres } from './projection';
import { ORIGIN, ringAt } from './testGeo';
import { rng, rotate } from './testShapes';

const { project } = localProjector(ORIGIN);
const rect = (x0: number, y0: number, x1: number, y1: number): Metres[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const box = (x0: number, y0: number, x1: number, y1: number): Box => ({ x0, y0, x1, y1 });
const bar = ringAt(rect(0, 0, 60, 30));
const parts = (ring: Position[], openings: Opening[]) => pierced(ring, cutoutsOf(ring, openings));

describe('courtyards and notches', () => {
  it('cuts a courtyard out of the middle and keeps the building in one piece', () => {
    const o = openingAt(bar, box(20, 10, 32, 20))!;
    expect(isNotch(o)).toBe(false);
    const [ring, ...more] = parts(bar, [o]);
    expect(more).toEqual([]);
    expect(polygonAreaM2(ring)).toBeCloseTo(1800 - 120, 1);
    expect(insideRing([26, 15], ring.map(project))).toBe(false);
    expect(wallsIn(ring)).toHaveLength(10);
    expect(loopsIn(ring).map((l) => Math.round(polygonAreaM2(l)))).toEqual([1800, 120]);
  });

  it('runs an opening near a wall out through it', () => {
    const o = openingAt(bar, box(20, 1, 30, 10))!;
    expect(o.open).toEqual([0]);
    const [ring, ...more] = parts(bar, [o]);
    expect(more).toEqual([]);
    expect(ring).toHaveLength(8);
    expect(polygonAreaM2(ring)).toBeCloseTo(1800 - 100, 1);
    expect(selfIntersects(ring.map(project))).toBe(false);
  });

  it('keeps a notch open and its back wall still when the wall is pulled', () => {
    const o = openingAt(bar, box(20, 0, 30, 10))!;
    for (const by of [6, -6]) {
      const pulled = pushPullEdge(bar, 0, by, null)!.ring;
      const [ring, ...more] = parts(pulled, [o]);
      expect(more).toEqual([]);
      expect(ring).toHaveLength(8);
      expect(polygonAreaM2(ring)).toBeCloseTo(60 * (30 + by) - 10 * (10 + by), 1);
      expect(openingSize(pulled, o).acrossM).toBeCloseTo(10 + by, 1);
    }
  });

  it('cuts a corner off', () => {
    const o = openingAt(bar, box(50, 20, 60, 30))!;
    expect(o.open).toEqual([1, 2]);
    expect(parts(bar, [o])[0]).toHaveLength(6);
  });

  it('leaves two pieces when it runs right across', () => {
    const o = openingAt(bar, box(20, 0, 30, 30))!;
    expect(parts(bar, [o]).map((r) => Math.round(polygonAreaM2(r))).sort()).toEqual([600, 900]);
  });

  it('refuses one that is too small, or misses the building', () => {
    expect(openingAt(bar, box(20, 10, 22, 20))).toBeNull();
    expect(openingAt(bar, box(200, 10, 220, 20))).toBeNull();
  });

  it('joins openings that overlap, and copes with two in a row', () => {
    const [a, b, c] = [box(10, 10, 20, 20), box(15, 12, 28, 18), box(40, 10, 50, 20)].map((k) => openingAt(bar, k)!);
    const [ring, ...more] = parts(bar, [a, b, c]);
    expect(more).toEqual([]);
    expect(polygonAreaM2(ring)).toBeCloseTo(1800 - 100 - 13 * 6 + 5 * 6 - 100, 1);
    expect(loopsIn(ring)).toHaveLength(3);
  });

  it('takes the right floor from any shape, however it is turned, and leaves a ring that can be filled', () => {
    const rand = rng(7);
    for (let n = 0; n < 150; n++) {
      const [w, d, t] = [40 + rand() * 30, 35 + rand() * 25, 16 + rand() * 12];
      const shape: Metres[] = n % 2 ? [[0, 0], [w, 0], [w, t], [t, t], [t, d], [0, d]] : rect(0, 0, w, d);
      const ring = ringAt(rotate(shape, rand() * 360));
      const frame = openingFrame(ring);
      const xs = frame.ring.map((p) => p[0]);
      const ys = frame.ring.map((p) => p[1]);
      const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
      const openings = Array.from({ length: 1 + Math.floor(rand() * 3) }, () => {
        const [x, y] = [x0 + rand() * 50, y0 + rand() * 40];
        return openingAt(ring, box(x, y, x + 4 + rand() * 10, y + 4 + rand() * 10));
      }).flatMap((o) => o ?? []);
      const made = parts(ring, openings);
      const cut = cutoutsOf(ring, openings).map((c) => c.map(project));
      const whole = ring.map(project);
      for (let k = 0; k < 200; k++) {
        const p = frame.back([x0 + rand() * 70, y0 + rand() * 60]);
        const m = project(p);
        const want = insideRing(m, whole) && !cut.some((c) => insideRing(m, c));
        expect(made.filter((r) => insideRing(m, r.map(project)))).toHaveLength(want ? 1 : 0);
      }
      for (const r of made) {
        const m = r.map(project);
        const filled = triangulate(m)!.reduce((sum, [a, b, c]) => sum + Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2, 0);
        expect(filled).toBeCloseTo(polygonAreaM2(r), 1);
      }
    }
  });

  it('measures the floor that is left', () => {
    expect(builtAreaM2(bar, undefined)).toBeCloseTo(1800, 1);
    expect(builtAreaM2(bar, [openingAt(bar, box(20, 10, 30, 20))!])).toBeCloseTo(1700, 1);
  });
});
