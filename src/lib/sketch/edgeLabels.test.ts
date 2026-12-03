import { describe, expect, it } from 'vitest';
import { edgeLabels, fitsOnScreen, formatEdgeM, labelWidthPx, uprightBearingDeg, visibleEdgeLabels } from './edgeLabels';
import { at, ringAt } from './testGeo';
import type { Metres } from './projection';

const pts = (m: Metres[]) => ringAt(m);

describe('edgeLabels', () => {
  it('open path with no cursor labels each drawn edge, none live', () => {
    const l = edgeLabels(pts([[0, 0], [10, 0], [10, 5]]), null, false);
    expect(l.map((e) => e.text)).toEqual(['10.0 m', '5.0 m']);
    expect(l.every((e) => !e.live)).toBe(true);
  });

  it('includes the rubber-band edge to the cursor, marked live', () => {
    const l = edgeLabels(pts([[0, 0], [10, 0]]), at(10, 7), false);
    expect(l).toHaveLength(2);
    expect(l[1]).toMatchObject({ live: true, text: '7.0 m' });
    expect(l[1].lengthM).toBeCloseTo(7, 3);
  });

  it('a single vertex with a cursor labels only the rubber band; no points gives nothing', () => {
    expect(edgeLabels([at(0, 0)], at(3, 4), false).map((e) => e.text)).toEqual(['5.0 m']);
    expect(edgeLabels([], at(3, 4), false)).toEqual([]);
    expect(edgeLabels([at(0, 0)], null, false)).toEqual([]);
  });

  it('closed adds the closing edge and ignores the cursor', () => {
    const open = edgeLabels(pts([[0, 0], [3, 0], [3, 4]]), null, false);
    const closed = edgeLabels(pts([[0, 0], [3, 0], [3, 4]]), at(50, 50), true);
    expect(open).toHaveLength(2);
    expect(closed).toHaveLength(3);
    expect(closed.some((e) => e.live)).toBe(false);
  });

  it('a 3-4-5 triangle reads 3.0, 4.0 and 5.0 m', () => {
    const l = edgeLabels(pts([[0, 0], [3, 0], [3, 4]]), null, true);
    expect(l.map((e) => e.text)).toEqual(['3.0 m', '4.0 m', '5.0 m']);
    expect(l[2].lengthM).toBeCloseTo(5, 3);
  });

  it('puts the label at the edge midpoint', () => {
    const [a, b] = pts([[0, 0], [10, 0]]);
    const [l] = edgeLabels([a, b], null, false);
    expect(l.position[0]).toBeCloseTo((a[0] + b[0]) / 2, 12);
    expect(l.position[1]).toBeCloseTo((a[1] + b[1]) / 2, 12);
  });

  it('formats to one decimal', () => {
    expect(formatEdgeM(12.349)).toBe('12.3 m');
    expect(formatEdgeM(0.04)).toBe('0.0 m');
    expect(formatEdgeM(1234.56)).toBe('1234.6 m');
  });

  it('skips zero-length and near-duplicate edges', () => {
    const l = edgeLabels(pts([[0, 0], [0, 0], [10, 0], [10.01, 0], [10, 10]]), null, true);
    expect(l.map((e) => e.text)).toEqual(['10.0 m', '10.0 m', '14.1 m']);
    expect(edgeLabels(pts([[0, 0], [0, 0]]), at(0, 0), false)).toEqual([]);
  });

  it('closed with fewer than three points has no closing edge', () => {
    expect(edgeLabels(pts([[0, 0], [5, 0]]), null, true)).toHaveLength(1);
  });

  it('keeps the same labels for clockwise and counter-clockwise rings', () => {
    const ring: Metres[] = [[0, 0], [20, 0], [20, 8], [0, 8]];
    const ccw = edgeLabels(pts(ring), null, true).map((e) => e.text).sort();
    const cw = edgeLabels(pts([...ring].reverse()), null, true).map((e) => e.text).sort();
    expect(cw).toEqual(ccw);
  });

  it('handles very small and very large edges', () => {
    expect(edgeLabels(pts([[0, 0], [0.2, 0]]), null, false)[0].text).toBe('0.2 m');
    expect(edgeLabels(pts([[0, 0], [20000, 0]]), null, false)[0].text).toBe('20000.0 m');
  });
});

describe('label bearing is never upside down', () => {
  it('stays in (-90, 90] for every direction', () => {
    for (let deg = 0; deg < 360; deg += 5) {
      const b = uprightBearingDeg(Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180));
      expect(b).toBeGreaterThan(-90);
      expect(b).toBeLessThanOrEqual(90);
    }
  });

  it('east is 0, north-east tilts up (negative clockwise), and west flips to read left to right', () => {
    expect(uprightBearingDeg(1, 0)).toBe(0);
    expect(uprightBearingDeg(-1, 0)).toBe(0);
    expect(uprightBearingDeg(1, 1)).toBeCloseTo(-45, 9);
    expect(uprightBearingDeg(-1, -1)).toBeCloseTo(-45, 9);
    expect(uprightBearingDeg(1, -1)).toBeCloseTo(45, 9);
  });

  it('a vertical edge reads upward at 90, not -90', () => {
    expect(uprightBearingDeg(0, 1)).toBe(90);
    expect(uprightBearingDeg(0, -1)).toBe(90);
  });

  it('applies to labels from real edges in every direction', () => {
    const origin = pts([[0, 0]])[0];
    for (let deg = 0; deg < 360; deg += 15) {
      const r = (deg * Math.PI) / 180;
      const [l] = edgeLabels([origin], at(10 * Math.cos(r), 10 * Math.sin(r)), false);
      expect(l.bearingDeg).toBeGreaterThan(-90);
      expect(l.bearingDeg).toBeLessThanOrEqual(90);
    }
  });
});

describe('edgeLabels cost', () => {
  const path = (n: number) => ringAt(Array.from({ length: n }, (_, i): Metres => [Math.cos((i / n) * 2 * Math.PI) * 50, Math.sin((i / n) * 2 * Math.PI) * 50]));

  it('a 200-vertex path with a cursor runs well under 5 ms', () => {
    const p = path(200);
    edgeLabels(p, at(1, 1), false);
    const start = performance.now();
    for (let i = 0; i < 20; i++) edgeLabels(p, at(i, i), false);
    expect((performance.now() - start) / 20).toBeLessThan(5);
  });

  it('is linear: 8x the vertices costs far less than 64x', () => {
    const time = (n: number) => {
      const p = path(n);
      const start = performance.now();
      for (let i = 0; i < 50; i++) edgeLabels(p, at(1, 1), true);
      return performance.now() - start;
    };
    time(200);
    expect(time(1600)).toBeLessThan(Math.max(time(200), 1) * 40);
  });
});

describe('edge label placement', () => {
  const textUp = (bearingDeg: number): Metres => [Math.sin((bearingDeg * Math.PI) / 180), Math.cos((bearingDeg * Math.PI) / 180)];
  const side = (l: ReturnType<typeof edgeLabels>[number]): Metres => {
    const up = textUp(l.bearingDeg);
    return l.below ? [-up[0], -up[1]] : up;
  };
  const dot = (a: Metres, b: Metres) => a[0] * b[0] + a[1] * b[1];
  const square: Metres[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const centre: Metres = [5, 5];
  const metres = (p: [number, number]): Metres => [(p[0] - at(0, 0)[0]) * 111320 * Math.cos((37.8 * Math.PI) / 180), (p[1] - at(0, 0)[1]) * 111320];

  it('puts every closed-ring label on the side away from the interior, either winding', () => {
    for (const ring of [square, [...square].reverse()]) {
      const labels = edgeLabels(pts(ring), null, true);
      expect(labels).toHaveLength(4);
      for (const l of labels) {
        const mid = metres(l.position);
        expect(dot(side(l), [mid[0] - centre[0], mid[1] - centre[1]])).toBeGreaterThan(0);
        expect(dot(l.outward, [mid[0] - centre[0], mid[1] - centre[1]])).toBeGreaterThan(0);
      }
    }
  });

  it('the label side is outside for edges in every direction of a rotated ring', () => {
    for (let deg = 0; deg < 360; deg += 7) {
      const r = (deg * Math.PI) / 180;
      const ring = square.map(([x, y]): Metres => [(x - 5) * Math.cos(r) - (y - 5) * Math.sin(r), (x - 5) * Math.sin(r) + (y - 5) * Math.cos(r)]);
      for (const l of edgeLabels(pts(ring), null, true)) {
        const mid = metres(l.position);
        expect(dot(side(l), mid)).toBeGreaterThan(0);
      }
    }
  });

  it('puts open-polyline labels, including the live segment, to the left of travel', () => {
    const labels = edgeLabels(pts([[0, 0], [10, 0], [10, -10]]), at(0, -10), false);
    const travel: Metres[] = [[1, 0], [0, -1], [-1, 0]];
    expect(labels).toHaveLength(3);
    expect(labels[2].live).toBe(true);
    labels.forEach((l, i) => {
      const left: Metres = [-travel[i][1], travel[i][0]];
      expect(dot(l.outward, left)).toBeCloseTo(1, 6);
      expect(dot(side(l), left)).toBeGreaterThan(0);
    });
  });

  it('still skips zero-length edges', () => {
    expect(edgeLabels(pts([[0, 0], [0, 0]]), at(0, 0), false)).toEqual([]);
  });
});

describe('hiding labels on short screen edges', () => {
  const at20 = (k: number) => (p: [number, number]) => ({ x: (p[0] - at(0, 0)[0]) * 111320 * Math.cos((37.8 * Math.PI) / 180) * k, y: 0 });
  const [long] = edgeLabels(pts([[0, 0], [30, 0]]), null, false);
  const [short] = edgeLabels(pts([[0, 0], [3, 0]]), null, false);

  it('estimates the width from the text at 12px', () => {
    expect(labelWidthPx('3.0 m')).toBeCloseTo(36, 6);
  });

  it('keeps a label when the edge is at least label width + 16px and drops it otherwise', () => {
    expect(fitsOnScreen(long, at20(5))).toBe(true);
    expect(fitsOnScreen(short, at20(5))).toBe(false);
    expect(fitsOnScreen(short, at20(17.4))).toBe(true);
    expect(visibleEdgeLabels([long, short], at20(5))).toEqual([long]);
  });

  it('drops everything when the edge collapses on screen (pitch)', () => {
    expect(visibleEdgeLabels([long], () => ({ x: 0, y: 0 }))).toEqual([]);
  });
});
