import { describe, expect, it } from 'vitest';
import { formatEdgeM, ringEdgeLengthM } from './edgeLabels';
import { localProjector } from './projection';
import { snapRingToOwnTenths, snapRingToStoredLengths } from './snapRing';
import { ORIGIN, ringAt } from './testGeo';

const rect = (w: number, l: number, x = 0, y = 0) => ringAt([[x, y], [x + w, y], [x + w, y + l], [x, y + l]]);

const centroid = (ring: ReturnType<typeof rect>) => {
  const { project } = localProjector(ORIGIN);
  const m = ring.map(project);
  return [0, 1].map((k) => m.reduce((s, p) => s + p[k], 0) / 4);
};

describe('snapRingToStoredLengths', () => {
  it.each([[9.84, 12.34], [9.86, 12.36], [9.8499, 12.3501], [9.85, 4.05]])('makes %f × %f edges equal their tenths from any origin', (w, l) => {
    const W = Number(w.toFixed(1));
    const L = Number(l.toFixed(1));
    const ring = snapRingToStoredLengths(rect(w, l, 7, -3), W, L);
    const elsewhere = [...ring.slice(1), ring[0]];
    for (const r of [ring, elsewhere]) {
      const want = (i: number) => (r === ring ? i % 2 === 0 : i % 2 === 1) ? W : L;
      for (let i = 0; i < 4; i++) expect(formatEdgeM(ringEdgeLengthM(r, i))).toBe(formatEdgeM(want(i)));
    }
    for (let i = 0; i < 4; i++) expect(Math.abs(ringEdgeLengthM(ring, i) - (i % 2 === 0 ? W : L))).toBeLessThan(1e-6);
  });

  it('keeps the centroid and heading, and the winding', () => {
    const turned = ringAt([[0, 0], [8, 6], [2, 14], [-6, 8]]);
    const out = snapRingToStoredLengths(turned, 10.2, 10.1);
    const [cx, cy] = centroid(turned);
    const [ox, oy] = centroid(out);
    expect(Math.hypot(ox - cx, oy - cy)).toBeLessThan(1e-6);
    const { project } = localProjector(ORIGIN);
    const [a, b] = [project(turned[1]), project(turned[0])];
    const [c, d] = [project(out[1]), project(out[0])];
    const heading = (p: number[], q: number[]) => Math.atan2(p[1] - q[1], p[0] - q[0]);
    expect(heading(c, d)).toBeCloseTo(heading(a, b), 6);
    const area = (r: typeof out) => r.map(project).reduce((s, p, i, m) => s + (p[0] * m[(i + 1) % 4][1] - m[(i + 1) % 4][0] * p[1]), 0);
    expect(Math.sign(area(out))).toBe(Math.sign(area(turned)));
  });

  it('leaves rings that are not four corners alone', () => {
    const tri = ringAt([[0, 0], [5, 0], [0, 5]]);
    expect(snapRingToStoredLengths(tri, 5, 5)).toBe(tri);
  });
});

describe('snapRingToOwnTenths', () => {
  it('snaps a rectangle to its own tenths and leaves a skewed quad alone', () => {
    const out = snapRingToOwnTenths(rect(9.84, 14.86));
    expect(['0', '1', '2', '3'].map((_, i) => formatEdgeM(ringEdgeLengthM(out, i)))).toEqual(['9.8 m', '14.9 m', '9.8 m', '14.9 m']);
    const skew = ringAt([[0, 0], [10, 0], [14, 10], [4, 10]]);
    expect(snapRingToOwnTenths(skew)).toBe(skew);
  });
});
