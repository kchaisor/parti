import { describe, expect, it } from 'vitest';
import type { PolygonGeometry, Position } from '../geo';
import { selfIntersects, signedAreaM } from './clip';
import { localProjector, type Metres } from './projection';
import { measureSketch } from './measure';
import { canPushPullEdge, edgeNormalOutward, hitTestEdge, pushPullEdge, ringInsideParcel, signedOffsetAlongNormalM } from './pushPull';
import { at, ORIGIN, parcelRect, ringAt } from './testGeo';
import { rng } from './testShapes';
import { EDGE_HIT_RADIUS_PX, MIN_OUTLINE_AREA_M2, MIN_PUSH_PULL_EDGE_M, PUSH_PULL_BOUNDARY_CLEARANCE_M } from './tolerances';

const { project } = localProjector(ORIGIN);
const metres = (ring: Position[], origin: Position = ORIGIN): Metres[] => ring.map(localProjector(origin).project);
const dist = (a: Position, b: Position) => Math.hypot(...(([x, y]) => [x, y] as Metres)([project(a)[0] - project(b)[0], project(a)[1] - project(b)[1]]));
const rect = ringAt([[0, 0], [20, 0], [20, 10], [0, 10]]);
const rectCw = [...rect].reverse();

function assertValid(before: Position[], after: Position[]) {
  const m = metres(after, before[0]);
  expect(m.flat().every(Number.isFinite)).toBe(true);
  expect(Math.sign(signedAreaM(m))).toBe(Math.sign(signedAreaM(metres(before, before[0]))));
  expect(Math.abs(signedAreaM(m))).toBeGreaterThanOrEqual(MIN_OUTLINE_AREA_M2 - 1e-6);
  for (let k = 0; k < m.length; k++) {
    const [a, b] = [m[k], m[(k + 1) % m.length]];
    expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeGreaterThanOrEqual(MIN_PUSH_PULL_EDGE_M - 1e-6);
  }
  expect(selfIntersects(m)).toBe(false);
}

describe('edgeNormalOutward', () => {
  it('points away from the interior for counter-clockwise and clockwise rings', () => {
    const ccw = edgeNormalOutward(rect, 0)!;
    expect(ccw[0]).toBeCloseTo(0, 6);
    expect(ccw[1]).toBeCloseTo(-1, 6);
    const cw = edgeNormalOutward(rectCw, 2)!;
    expect(cw[1]).toBeCloseTo(-1, 6);
    expect(edgeNormalOutward(rect, 1)![0]).toBeCloseTo(1, 6);
    expect(edgeNormalOutward(rectCw, 0)![1]).toBeCloseTo(1, 6);
    expect(edgeNormalOutward(rectCw, 1)![0]).toBeCloseTo(1, 6);
  });

  it('is null for a degenerate edge, bad index or tiny ring', () => {
    expect(edgeNormalOutward([rect[0], rect[0], rect[1], rect[2]], 0)).toBeNull();
    expect(edgeNormalOutward(rect, 9)).toBeNull();
    expect(edgeNormalOutward(rect.slice(0, 2), 0)).toBeNull();
  });
});

describe('pushPullEdge on a rectangle', () => {
  it.each([5, -4])('moves only that edge by %d m, stretches the neighbours and leaves the opposite edge fixed', (off) => {
    for (const ring of [rect, rectCw]) {
      const i = ring === rect ? 1 : 0;
      const r = pushPullEdge(ring, i, off, null)!;
      expect(r.clamped).toBe('none');
      expect(r.offsetM).toBeCloseTo(off, 9);
      const j = (i + 1) % 4;
      const k = (i + 2) % 4;
      const l = (i + 3) % 4;
      expect(dist(r.ring[k], ring[k])).toBeLessThan(1e-6);
      expect(dist(r.ring[l], ring[l])).toBeLessThan(1e-6);
      const nrm = edgeNormalOutward(ring, i)!;
      for (const v of [i, j]) {
        const d = [project(r.ring[v])[0] - project(ring[v])[0], project(r.ring[v])[1] - project(ring[v])[1]];
        expect(d[0] * nrm[0] + d[1] * nrm[1]).toBeCloseTo(off, 6);
        expect(Math.abs(d[0] * nrm[1] - d[1] * nrm[0])).toBeLessThan(1e-6);
      }
      assertValid(ring, r.ring);
    }
  });

  it('offset 0 is the identity', () => {
    const r = pushPullEdge(rect, 2, 0, null)!;
    expect(r.ring).toEqual(rect);
    expect(r).toMatchObject({ offsetM: 0, clamped: 'none' });
  });

  it('keeps the winding and area follows width times depth', () => {
    const r = pushPullEdge(rect, 1, 5, null)!;
    expect(signedAreaM(metres(r.ring))).toBeCloseTo(25 * 10, 4);
    const cw = pushPullEdge(rectCw, 0, 5, null)!;
    expect(signedAreaM(metres(cw.ring))).toBeCloseTo(-300, 4);
  });

  it('returns null for bad input', () => {
    expect(pushPullEdge(rect, 4, 1, null)).toBeNull();
    expect(pushPullEdge(rect, 0, NaN, null)).toBeNull();
    expect(pushPullEdge(rect.slice(0, 2), 0, 1, null)).toBeNull();
  });
});

describe('pushPullEdge on other rings', () => {
  const quad = ringAt([[0, 0], [20, 2], [18, 12], [-2, 9]]);
  const penta = ringAt([[0, 0], [20, 0], [20, 10], [10, 16], [0, 10]]);

  it.each([[quad], [penta]])('still gives a valid ring on every edge', (ring) => {
    for (let i = 0; i < ring.length; i++) {
      for (const off of [3, -2]) {
        const r = pushPullEdge(ring, i, off, null);
        if (!r) continue;
        assertValid(ring, r.ring);
        expect(r.offsetM).toBeCloseTo(off, 6);
        const nrm = edgeNormalOutward(ring, i)!;
        const a = project(r.ring[i]);
        const b = project(r.ring[(i + 1) % ring.length]);
        const along = [b[0] - a[0], b[1] - a[1]];
        expect(Math.abs(along[0] * nrm[0] + along[1] * nrm[1])).toBeLessThan(1e-6);
      }
    }
  });

  it('moves only the edge and its two neighbours', () => {
    const r = pushPullEdge(penta, 1, 2, null)!;
    for (const k of [3, 4]) expect(r.ring[k]).toEqual(penta[k]);
    expect(r.ring[0]).toEqual(penta[0]);
  });

  it('returns null, not NaN, when a neighbour is parallel to the moved edge', () => {
    const trapezoidBack = ringAt([[0, 0], [10, 0], [10, 10], [5, 10], [5, 5], [0, 5]]);
    expect(canPushPullEdge(trapezoidBack, 1)).toBe(true);
    const spike = ringAt([[0, 0], [10, 0], [20, 0], [10, 10]]);
    expect(pushPullEdge(spike, 0, 1, null)).toBeNull();
    expect(pushPullEdge(spike, 0, 0, null)).toBeNull();
    expect(canPushPullEdge(spike, 0)).toBe(false);
    expect(canPushPullEdge(rect, 0)).toBe(true);
  });
});

describe('min-size clamp', () => {
  it('a huge inward pull stops at the minimum depth', () => {
    const r = pushPullEdge(rect, 1, -500, null)!;
    expect(r.clamped).toBe('min-size');
    expect(r.offsetM).toBeLessThan(0);
    expect(r.offsetM).toBeGreaterThan(-20);
    assertValid(rect, r.ring);
    expect(Math.abs(signedAreaM(metres(r.ring, rect[0])))).toBeGreaterThanOrEqual(MIN_OUTLINE_AREA_M2 - 1e-6);
  });

  it('never collapses, inverts or produces NaN over random offsets and edges', () => {
    const rand = rng(7);
    const rings = [rect, rectCw, ringAt([[0, 0], [20, 2], [18, 12], [-2, 9]]), ringAt([[0, 0], [20, 0], [20, 10], [10, 16], [0, 10]]), ringAt([[0, 0], [12, 0], [12, 6], [6, 6], [6, 12], [0, 12]])];
    let applied = 0;
    for (let n = 0; n < 400; n++) {
      const ring = rings[n % rings.length];
      const i = Math.floor(rand() * ring.length);
      const off = (rand() - 0.5) * 120;
      const r = pushPullEdge(ring, i, off, null);
      if (!r) continue;
      applied++;
      assertValid(ring, r.ring);
      expect(Math.abs(r.offsetM)).toBeLessThanOrEqual(Math.abs(off) + 1e-9);
      expect(Math.sign(r.offsetM) * Math.sign(off)).toBeGreaterThanOrEqual(0);
      if (Math.abs(r.offsetM) < Math.abs(off) - 1e-6) expect(r.clamped).not.toBe('none');
    }
    expect(applied).toBeGreaterThan(300);
  });
});

describe('parcel boundary clamp', () => {
  const parcel = parcelRect(-5, -5, 30, 20);
  const small = ringAt([[2, 2], [12, 2], [12, 8], [2, 8]]);

  it('stops an outward pull where the new edge reaches the boundary', () => {
    const r = pushPullEdge(small, 1, 100, parcel)!;
    expect(r.clamped).toBe('boundary');
    expect(r.offsetM).toBeCloseTo(18 - PUSH_PULL_BOUNDARY_CLEARANCE_M, 3);
    expect(ringInsideParcel(r.ring, parcel)).toBe(true);
    const over = pushPullEdge(small, 1, 18.5, null)!;
    expect(ringInsideParcel(over.ring, parcel)).toBe(false);
  });

  it('is not clamped when the pull stays inside, and inward pulls are never boundary-clamped', () => {
    expect(pushPullEdge(small, 1, 10, parcel)).toMatchObject({ clamped: 'none', offsetM: 10 });
    expect(pushPullEdge(small, 1, -3, parcel)).toMatchObject({ clamped: 'none', offsetM: -3 });
  });

  it('works on all four sides and for clockwise rings', () => {
    for (const ring of [small, [...small].reverse()]) {
      for (let i = 0; i < 4; i++) {
        const r = pushPullEdge(ring, i, 500, parcel)!;
        expect(r.clamped).toBe('boundary');
        expect(ringInsideParcel(r.ring, parcel)).toBe(true);
      }
    }
  });

  it('clamps outward to 0 when the ring already pokes outside, but inward still works', () => {
    const poking = ringAt([[2, 2], [40, 2], [40, 8], [2, 8]]);
    expect(ringInsideParcel(poking, parcel)).toBe(false);
    const out = pushPullEdge(poking, 0, 5, parcel)!;
    expect(out).toMatchObject({ offsetM: 0, clamped: 'boundary' });
    expect(out.ring).toEqual(poking);
    const inward = pushPullEdge(poking, 0, -2, parcel)!;
    expect(inward).toMatchObject({ clamped: 'none', offsetM: -2 });
  });

  it('a null parcel means no boundary clamp', () => {
    expect(pushPullEdge(small, 1, 100, null)).toMatchObject({ clamped: 'none', offsetM: 100 });
  });

  it('a MultiPolygon counts as inside when inside any one polygon, holes ignored', () => {
    const a = parcelRect(-5, -5, 30, 20).coordinates as number[][][];
    const b = parcelRect(100, 100, 110, 110).coordinates as number[][][];
    const multi = { type: 'MultiPolygon' as const, coordinates: [a, b] };
    expect(ringInsideParcel(small, multi)).toBe(true);
    expect(pushPullEdge(small, 1, 100, multi)!.clamped).toBe('boundary');
    const withHole = { type: 'Polygon' as const, coordinates: [a[0], ringAt([[5, 3], [8, 3], [8, 6], [5, 6]])] };
    expect(ringInsideParcel(small, withHole)).toBe(true);
  });

  it('a concave parcel stops the pull before an edge would cross a re-entrant corner', () => {
    const l = { type: 'Polygon' as const, coordinates: [ringAt([[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30], [0, 0]])] };
    const ring = ringAt([[1, 1], [8, 1], [8, 8], [1, 8]]);
    const r = pushPullEdge(ring, 1, 50, l)!;
    expect(r.clamped).toBe('boundary');
    expect(ringInsideParcel(r.ring, l)).toBe(true);
    expect(r.offsetM).toBeLessThan(23);
  });

  it('a ring flush with the boundary can be pulled inward and holds at 0 outward', () => {
    const flush = ringAt([[-5, -5], [10, -5], [10, 5], [-5, 5]]);
    expect(ringInsideParcel(flush, parcel)).toBe(false);
    expect(pushPullEdge(flush, 0, 3, parcel)).toMatchObject({ offsetM: 0, clamped: 'boundary' });
    expect(pushPullEdge(flush, 0, -3, parcel)).toMatchObject({ offsetM: -3, clamped: 'none' });
  });
});

describe('boundary clamp lands strictly inside, as the panel reads it', () => {
  const rot = (pts: Metres[], deg: number, c: Metres): Metres[] => {
    const [cs, sn] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
    return pts.map(([x, y]) => [c[0] + (x - c[0]) * cs - (y - c[1]) * sn, c[1] + (x - c[0]) * sn + (y - c[1]) * cs]);
  };
  const poly = (pts: Metres[]): PolygonGeometry => ({ type: 'Polygon', coordinates: [ringAt([...pts, pts[0]])] });
  const box: Metres[] = [[1, 1], [8, 1], [8, 8], [1, 8]];
  const cases: [string, PolygonGeometry, Metres[]][] = [
    ['rectangle', parcelRect(-5, -5, 30, 20), [[2, 2], [12, 2], [12, 8], [2, 8]]],
    ['rotated rectangle', poly(rot([[-5, -5], [30, -5], [30, 20], [-5, 20]], 33, [0, 0])), rot([[2, 2], [12, 2], [12, 8], [2, 8]], 33, [0, 0])],
    ['L shape', poly([[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]]), box],
    ['irregular', poly([[0, 0], [30, 3], [26, 22], [12, 14], [-4, 24]]), [[6, 4], [14, 4], [14, 10], [6, 10]]],
    [
      'MultiPolygon',
      { type: 'MultiPolygon', coordinates: [[ringAt([[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30], [0, 0]])], parcelRect(100, 100, 110, 110).coordinates as number[][][]] },
      box,
    ],
  ];
  const panel = (ring: Position[], parcel: PolygonGeometry) => measureSketch(ring, true, parcel)!;

  it.each(cases)('%s: a far outward pull on every edge, both windings, reads inside and is idempotent', (_name, parcel, pts) => {
    const ccw = ringAt(pts);
    for (const ring of [ccw, [...ccw].reverse()]) {
      expect(panel(ring, parcel).within).toBe(true);
      for (let i = 0; i < ring.length; i++) {
        const r = pushPullEdge(ring, i, 50, parcel)!;
        expect(r.clamped).toBe('boundary');
        const m = panel(r.ring, parcel);
        expect(m.within).toBe(true);
        expect(m.outsideVertices).toBe(0);
        expect(m.minBoundaryM).toBeGreaterThanOrEqual(PUSH_PULL_BOUNDARY_CLEARANCE_M - 1e-6);
        const again = pushPullEdge(r.ring, i, 1, parcel)!;
        expect(again.clamped).toBe('boundary');
        again.ring.forEach((p, k) => expect(dist(p, r.ring[k])).toBeLessThan(1e-6));
      }
    }
  });

  it.each(cases)('%s: random pulls from an inside ring keep reading inside', (_name, parcel, pts) => {
    const rand = rng(11);
    const ccw = ringAt(pts);
    for (let n = 0; n < 200; n++) {
      const ring = n % 2 ? [...ccw].reverse() : ccw;
      const i = Math.floor(rand() * ring.length);
      const r = pushPullEdge(ring, i, (rand() - 0.4) * 80, parcel);
      if (!r) continue;
      expect(panel(r.ring, parcel).within).toBe(true);
    }
  });
});

describe('hitTestEdge', () => {
  const square = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];

  it('picks the nearest edge within the radius and respects the radius', () => {
    expect(hitTestEdge(square, { x: 50, y: 4 }, EDGE_HIT_RADIUS_PX)).toBe(0);
    expect(hitTestEdge(square, { x: 96, y: 50 }, EDGE_HIT_RADIUS_PX)).toBe(1);
    expect(hitTestEdge(square, { x: 50, y: 50 }, EDGE_HIT_RADIUS_PX)).toBeNull();
    expect(EDGE_HIT_RADIUS_PX).toBe(12);
    expect(hitTestEdge(square, { x: 50, y: 11 }, EDGE_HIT_RADIUS_PX)).toBe(0);
    expect(hitTestEdge(square, { x: 50, y: 12 }, EDGE_HIT_RADIUS_PX)).toBe(0);
    expect(hitTestEdge(square, { x: 50, y: 12.5 }, EDGE_HIT_RADIUS_PX)).toBeNull();
    expect(hitTestEdge(square, { x: 50, y: -13 }, EDGE_HIT_RADIUS_PX)).toBeNull();
  });

  it('nearest wins near a corner', () => {
    expect(hitTestEdge(square, { x: 98, y: 5 }, EDGE_HIT_RADIUS_PX)).toBe(1);
    expect(hitTestEdge(square, { x: 90, y: 2 }, EDGE_HIT_RADIUS_PX)).toBe(0);
  });

  it('measures to the segment, not the infinite line', () => {
    expect(hitTestEdge(square, { x: 150, y: 0 }, EDGE_HIT_RADIUS_PX)).toBeNull();
  });

  it('ignores degenerate edges', () => {
    const ring = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 0 }];
    expect(hitTestEdge(ring, { x: 0, y: 3 }, EDGE_HIT_RADIUS_PX)).toBe(1);
    expect(hitTestEdge([{ x: 5, y: 5 }], { x: 5, y: 5 }, EDGE_HIT_RADIUS_PX)).toBeNull();
    expect(hitTestEdge([], { x: 0, y: 0 }, EDGE_HIT_RADIUS_PX)).toBeNull();
  });

  it('works on a pitched-like skewed projection of the ground ring', () => {
    const skew = ringAt([[0, 0], [20, 0], [20, 10], [0, 10]]).map((p) => {
      const [x, y] = project(p);
      return { x: 300 + x * 12 + y * 5, y: 500 - y * 4 };
    });
    expect(hitTestEdge(skew, { x: skew[2].x - 40, y: skew[2].y + 3 }, EDGE_HIT_RADIUS_PX)).toBe(2);
    expect(hitTestEdge(skew, { x: (skew[0].x + skew[1].x) / 2, y: skew[0].y - 5 }, EDGE_HIT_RADIUS_PX)).toBe(0);
    expect(hitTestEdge(skew, { x: (skew[0].x + skew[3].x) / 2 - 8, y: (skew[0].y + skew[3].y) / 2 }, EDGE_HIT_RADIUS_PX)).toBe(3);
  });
});

describe('signedOffsetAlongNormalM', () => {
  it('is the cursor travel along the outward normal', () => {
    expect(signedOffsetAlongNormalM(rect, 0, at(5, 0), at(5, -3))).toBeCloseTo(3, 6);
    expect(signedOffsetAlongNormalM(rect, 0, at(5, 0), at(5, 2))).toBeCloseTo(-2, 6);
    expect(signedOffsetAlongNormalM(rect, 1, at(20, 5), at(24, 9))).toBeCloseTo(4, 6);
    expect(signedOffsetAlongNormalM(rectCw, 2, at(5, 0), at(5, -3))).toBeCloseTo(3, 6);
  });

  it('ignores travel along the edge and is 0 for a degenerate edge', () => {
    expect(signedOffsetAlongNormalM(rect, 0, at(5, 0), at(15, 0))).toBeCloseTo(0, 6);
    expect(signedOffsetAlongNormalM([rect[0], rect[0], rect[1], rect[2]], 0, at(0, 0), at(0, -3))).toBe(0);
  });

  it('is path independent: only the endpoints matter', () => {
    const direct = signedOffsetAlongNormalM(rect, 2, at(10, 10), at(10, 13));
    expect(direct).toBeCloseTo(3, 6);
  });
});
