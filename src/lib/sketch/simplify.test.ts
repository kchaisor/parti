import { describe, expect, it } from 'vitest';
import { polygonAreaM2 } from './measure';
import { simplifyStroke } from './simplify';
import { ringAt } from './testGeo';
import type { Metres } from './projection';

function walk(corners: Metres[], step: number, jitter: number): Metres[] {
  const out: Metres[] = [];
  let n = 0;
  for (let i = 0; i < corners.length - 1; i++) {
    const [x0, y0] = corners[i];
    const [x1, y1] = corners[i + 1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    for (let d = 0; d < len; d += step) {
      const t = d / len;
      const j = Math.sin(n++ * 12.9898) * jitter;
      out.push([x0 + (x1 - x0) * t + j, y0 + (y1 - y0) * t - j]);
    }
  }
  out.push(corners[corners.length - 1]);
  return out;
}

describe('simplifyStroke', () => {
  it('keeps an L-shaped stroke as an L with six vertices', () => {
    const L: Metres[] = [[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30], [0, 0]];
    const ring = simplifyStroke(ringAt(walk(L, 1, 0.2)))!;
    expect(ring).toHaveLength(6);
    expect(polygonAreaM2(ring)).toBeCloseTo(30 * 10 + 10 * 20, -1);
  });

  it('keeps a rectangle stroke as four vertices even when it starts mid-edge', () => {
    const R: Metres[] = [[15, 0], [30, 0], [30, 20], [0, 20], [0, 0], [15, 0]];
    expect(simplifyStroke(ringAt(walk(R, 1, 0.2)))).toHaveLength(4);
  });

  it('does not square up a skewed quadrilateral', () => {
    const Q: Metres[] = [[0, 0], [30, 5], [28, 25], [2, 20], [0, 0]];
    const ring = simplifyStroke(ringAt(walk(Q, 1, 0.1)))!;
    expect(ring).toHaveLength(4);
  });

  it('only returns points from the original stroke', () => {
    const stroke = ringAt(walk([[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]], 1, 0.1));
    const ring = simplifyStroke(stroke)!;
    for (const p of ring) expect(stroke).toContainEqual(p);
  });

  it('rejects tiny, flat or too-short strokes', () => {
    expect(simplifyStroke(ringAt([[0, 0], [1, 0]]))).toBeNull();
    expect(simplifyStroke(ringAt(walk([[0, 0], [20, 0], [0, 0]], 1, 0)))).toBeNull();
    expect(simplifyStroke(ringAt([[0, 0], [0.5, 0], [0.5, 0.5], [0, 0.5], [0, 0]]))).toBeNull();
  });
});
