import { describe, expect, it } from 'vitest';
import type { PolygonGeometry, Position } from '../geo';
import { guideLine, orthoSnap } from './orthoSnap';
import { localProjector, type Metres } from './projection';
import { at, parcelRect, ringAt } from './testGeo';
import * as T from './tolerances';

const TOL = T.SNAP_ORTHO_TOLERANCE_DEG;
const rad = (d: number) => (d * Math.PI) / 180;
const polar = (origin: Metres, deg: number, len: number): Position => at(origin[0] + len * Math.cos(rad(deg)), origin[1] + len * Math.sin(rad(deg)));

function lineAngleDeg(last: Position, p: Position, axisDeg: number): number {
  const [x, y] = localProjector(last).project(p);
  const a = (Math.atan2(y, x) * 180) / Math.PI - axisDeg;
  const m = ((a % 180) + 180) % 180;
  return Math.min(m, 180 - m);
}

const rect = parcelRect(0, 0, 40, 30);
const last: Position = at(10, 5);
const lastM: Metres = [10, 5];

describe('orthoSnap on an axis-aligned parcel', () => {
  it('locks perpendicular to the nearest (south) edge and the length follows the cursor projection', () => {
    const r = orthoSnap(last, polar(lastM, 90 + 3, 8), rect);
    expect(r.kind).toBe('perpendicular');
    const [x, y] = localProjector(last).project(r.point);
    expect(x).toBeCloseTo(0, 6);
    expect(y).toBeCloseTo(8 * Math.cos(rad(3)), 3);
  });

  it('locks parallel to the nearest edge', () => {
    const r = orthoSnap(last, polar(lastM, -4, 9), rect);
    expect(r.kind).toBe('parallel');
    const [x, y] = localProjector(last).project(r.point);
    expect(y).toBeCloseTo(0, 6);
    expect(x).toBeCloseTo(9 * Math.cos(rad(4)), 3);
  });

  it('locks both directions of the line (backwards parallel, downward perpendicular)', () => {
    expect(orthoSnap(last, polar(lastM, 180 + 2, 5), rect).kind).toBe('parallel');
    const down = orthoSnap(last, polar(lastM, -90 + 2, 3), rect);
    expect(down.kind).toBe('perpendicular');
    expect(localProjector(last).project(down.point)[1]).toBeLessThan(0);
  });

  it('returns the referenced edge', () => {
    const r = orthoSnap(last, polar(lastM, 90, 8), rect);
    expect(r.edge).toEqual([at(0, 0), at(40, 0)]);
  });

  it('does not lock outside the tolerance', () => {
    const c = polar(lastM, 45, 8);
    expect(orthoSnap(last, c, rect)).toEqual({ point: c, kind: null, edge: null });
    const c2 = polar(lastM, 90 + TOL + 0.5, 8);
    expect(orthoSnap(last, c2, rect).kind).toBeNull();
  });

  it('includes the tolerance boundary and excludes just past it', () => {
    expect(orthoSnap(last, polar(lastM, 90 + TOL - 0.01, 8), rect).kind).toBe('perpendicular');
    expect(orthoSnap(last, polar(lastM, 90 + TOL + 0.01, 8), rect).kind).toBeNull();
    expect(orthoSnap(last, polar(lastM, TOL - 0.01, 8), rect).kind).toBe('parallel');
    expect(orthoSnap(last, polar(lastM, TOL + 0.01, 8), rect).kind).toBeNull();
  });

  it('honours an explicit tolerance argument', () => {
    const c = polar(lastM, 90 + 10, 8);
    expect(orthoSnap(last, c, rect, 6).kind).toBeNull();
    expect(orthoSnap(last, c, rect, 12).kind).toBe('perpendicular');
  });

  it('is disabled by the flag (Alt) and returns the raw cursor', () => {
    const c = polar(lastM, 91, 8);
    expect(orthoSnap(last, c, rect, TOL, true)).toEqual({ point: c, kind: null, edge: null });
  });

  it('never snaps a segment shorter than 0.3 m, nor a zero segment', () => {
    const short = polar(lastM, 90, T.SNAP_MIN_SEGMENT_M - 0.01);
    expect(orthoSnap(last, short, rect).kind).toBeNull();
    expect(orthoSnap(last, last, rect)).toEqual({ point: last, kind: null, edge: null });
    expect(orthoSnap(last, polar(lastM, 90, T.SNAP_MIN_SEGMENT_M + 0.01), rect).kind).toBe('perpendicular');
  });

  it('does nothing without a parcel', () => {
    const c = polar(lastM, 90, 8);
    expect(orthoSnap(last, c, null).kind).toBeNull();
  });

  it('is idempotent: snapping a snapped point leaves it unchanged', () => {
    for (const deg of [93, 87, 3, -3, 177, 183, 267]) {
      const first = orthoSnap(last, polar(lastM, deg, 7), rect);
      expect(first.kind).not.toBeNull();
      const again = orthoSnap(last, first.point, rect);
      expect(again.kind).toBe(first.kind);
      expect(again.point[0]).toBeCloseTo(first.point[0], 12);
      expect(again.point[1]).toBeCloseTo(first.point[1], 12);
    }
  });
});

describe('orthoSnap geometry', () => {
  const rotated = (deg: number): PolygonGeometry => {
    const c = Math.cos(rad(deg));
    const s = Math.sin(rad(deg));
    const pts: Metres[] = [[0, 0], [40, 0], [40, 30], [0, 30], [0, 0]].map(([x, y]) => [x * c - y * s, x * s + y * c]);
    return { type: 'Polygon', coordinates: [ringAt(pts)] };
  };

  it('works on rotated parcels, with the point exactly on the ray (angle error < 1e-6 deg)', () => {
    for (const rot of [17, 33, 90, 123, -48]) {
      const parcel = rotated(rot);
      const c = Math.cos(rad(rot));
      const s = Math.sin(rad(rot));
      const o: Metres = [10 * c - 5 * s, 10 * s + 5 * c];
      const from = at(o[0], o[1]);
      for (const [off, kind, axis] of [[92, 'perpendicular', rot + 90], [-3, 'parallel', rot], [177, 'parallel', rot], [268, 'perpendicular', rot + 90]] as const) {
        const r = orthoSnap(from, polar(o, rot + off, 6), parcel);
        expect(r.kind).toBe(kind);
        const [ex, ey] = localProjector(from).project(r.edge![1]);
        const [sx, sy] = localProjector(from).project(r.edge![0]);
        const edgeDeg = (Math.atan2(ey - sy, ex - sx) * 180) / Math.PI;
        expect(lineAngleDeg(from, r.point, edgeDeg + (kind === 'perpendicular' ? 90 : 0))).toBeLessThan(1e-6);
        expect(axis).toBeDefined();
      }
    }
  });

  it('gives the same result for clockwise and anticlockwise rings', () => {
    const ccw = rect;
    const cw: PolygonGeometry = { type: 'Polygon', coordinates: [[...(rect.coordinates[0] as number[][])].reverse()] };
    const c = polar(lastM, 93, 8);
    const a = orthoSnap(last, c, ccw);
    const b = orthoSnap(last, c, cw);
    expect(b.kind).toBe(a.kind);
    expect(b.point[0]).toBeCloseTo(a.point[0], 12);
    expect(b.point[1]).toBeCloseTo(a.point[1], 12);
  });

  it('handles MultiPolygon parcels and uses the polygon whose edge is nearest', () => {
    const near = rotated(0).coordinates;
    const far = ringAt([[200, 200], [230, 215], [215, 240], [200, 200]]);
    const multi: PolygonGeometry = { type: 'MultiPolygon', coordinates: [near as number[][][], [far] as number[][][]] };
    const r = orthoSnap(last, polar(lastM, 91, 8), multi);
    expect(r.kind).toBe('perpendicular');
    expect(r.edge).toEqual([at(0, 0), at(40, 0)]);
  });

  it('uses the nearest edge, not any edge: an oblique edge nearer than the axis edges wins', () => {
    const tri: PolygonGeometry = { type: 'Polygon', coordinates: [ringAt([[0, 0], [60, 0], [60, 60], [0, 0]])] };
    const from = at(30, 28);
    const r = orthoSnap(from, polar([30, 28], 45 + 90 + 2, 6), tri);
    expect(r.kind).toBe('perpendicular');
    expect(r.edge).toEqual([at(60, 60), at(0, 0)]);
    expect(orthoSnap(from, polar([30, 28], 92, 6), tri).kind).toBeNull();
  });

  it('at a corner, where two edges are equally near, takes the smaller angular error', () => {
    const corner = at(0, 0);
    const r = orthoSnap(corner, polar([0, 0], 3, 6), rect);
    expect(r.kind).not.toBeNull();
    expect(localProjector(corner).project(r.point)[1]).toBeCloseTo(0, 6);
    const up = orthoSnap(corner, polar([0, 0], 89, 6), rect);
    expect(up.kind).toBe('perpendicular');
    expect(localProjector(corner).project(up.point)[0]).toBeCloseTo(0, 6);
  });

  it('chooses the smaller error between parallel and perpendicular of the same edge', () => {
    const wide = orthoSnap(last, polar(lastM, 90 - 5, 8), rect, 50);
    expect(wide.kind).toBe('perpendicular');
    const par = orthoSnap(last, polar(lastM, 30, 8), rect, 50);
    expect(par.kind).toBe('parallel');
  });

  it('ignores reference edges shorter than 1 m', () => {
    const sliver: PolygonGeometry = { type: 'Polygon', coordinates: [ringAt([[0, 0], [40, 0], [40, 30], [0.5, 30], [0, 29.5], [0, 0]])] };
    const from = at(0.3, 29.7);
    const r = orthoSnap(from, polar([0.3, 29.7], 91, 6), sliver);
    expect(r.edge && Math.hypot(...(localProjector(r.edge[0]).project(r.edge[1])))).toBeGreaterThanOrEqual(T.SNAP_MIN_REFERENCE_EDGE_M);
  });

  it('considers interior rings (holes) as reference edges', () => {
    const hole = ringAt([[15, 10], [25, 10], [25, 20], [15, 20], [15, 10]]);
    const withHole: PolygonGeometry = { type: 'Polygon', coordinates: [rect.coordinates[0] as number[][], hole] };
    const from = at(20, 8.5);
    const r = orthoSnap(from, polar([20, 8.5], 92, 3), withHole);
    expect(r.kind).toBe('perpendicular');
    expect(r.edge).toEqual([at(15, 10), at(25, 10)]);
  });
});

describe('guideLine', () => {
  it('extends the edge by 3 m at each end along its own direction', () => {
    const [a, b] = guideLine([at(0, 0), at(40, 0)]);
    const p = localProjector(at(0, 0));
    expect(p.project(a)[0]).toBeCloseTo(-T.SNAP_GUIDE_EXTEND_M, 6);
    expect(p.project(b)[0]).toBeCloseTo(40 + T.SNAP_GUIDE_EXTEND_M, 6);
    expect(p.project(a)[1]).toBeCloseTo(0, 6);
  });

  it('returns the edge for a degenerate edge', () => {
    expect(guideLine([at(1, 1), at(1, 1)])).toEqual([at(1, 1), at(1, 1)]);
  });
});

describe('snap tolerances', () => {
  it('default tolerance is 6 degrees', () => {
    expect(T.SNAP_ORTHO_TOLERANCE_DEG).toBe(6);
  });
});
