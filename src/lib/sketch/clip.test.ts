import { describe, expect, it } from 'vitest';
import { footprintOf, signedAreaM, triangulate } from './clip';
import { localProjector, type Metres } from './projection';
import { at, ORIGIN, parcelRect, ringAt } from './testGeo';
import type { PolygonGeometry } from '../geo';

const { project } = localProjector(ORIGIN);
const rect = (x0: number, y0: number, x1: number, y1: number) => ringAt([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
const lShape = (): PolygonGeometry => ({
  type: 'Polygon',
  coordinates: [ringAt([[0, 0], [40, 0], [40, 10], [10, 10], [10, 40], [0, 40], [0, 0]])],
});

describe('footprintOf with trim off', () => {
  it('returns the outline untouched with its area', () => {
    const f = footprintOf(rect(0, 0, 10, 20), parcelRect(0, 0, 50, 50), false);
    expect(f).toMatchObject({ kind: 'ok', trimmed: false });
    if (f.kind === 'ok') {
      expect(f.areaM2).toBeCloseTo(200, 3);
      expect(f.untrimmedAreaM2).toBeCloseTo(200, 3);
      expect(f.rings).toHaveLength(1);
    }
  });

  it('is the same for a clockwise outline', () => {
    const f = footprintOf([...rect(0, 0, 10, 20)].reverse(), null, false);
    expect(f.kind === 'ok' && f.areaM2).toBeCloseTo(200, 3);
  });
});

describe('footprintOf with trim on (convex parcel and triangulated concave parcel)', () => {
  it('fully inside the parcel keeps the single outline ring', () => {
    const f = footprintOf(rect(10, 10, 20, 20), parcelRect(0, 0, 50, 50), true);
    expect(f).toMatchObject({ kind: 'ok', trimmed: false });
    if (f.kind === 'ok') {
      expect(f.rings).toHaveLength(1);
      expect(f.areaM2).toBeCloseTo(100, 3);
    }
  });

  it('partial overlap clips to the parcel and reports both areas', () => {
    const f = footprintOf(rect(40, 10, 60, 20), parcelRect(0, 0, 50, 50), true);
    expect(f.kind).toBe('ok');
    if (f.kind === 'ok') {
      expect(f.trimmed).toBe(true);
      expect(f.untrimmedAreaM2).toBeCloseTo(200, 3);
      expect(f.areaM2).toBeCloseTo(100, 2);
      const xs = f.rings.flat().map((p) => project(p)[0]);
      expect(Math.max(...xs)).toBeLessThanOrEqual(50.001);
    }
  });

  it('disjoint outline is empty', () => {
    const f = footprintOf(rect(100, 100, 110, 110), parcelRect(0, 0, 50, 50), true);
    expect(f).toEqual({ kind: 'empty', untrimmedAreaM2: expect.closeTo(100, 1) });
  });

  it('an outline that only touches the boundary is empty', () => {
    expect(footprintOf(rect(50, 0, 60, 10), parcelRect(0, 0, 50, 50), true).kind).toBe('empty');
  });

  it('an outline that swallows the parcel clips to the whole parcel', () => {
    const f = footprintOf(rect(-10, -10, 100, 100), parcelRect(0, 0, 50, 50), true);
    expect(f.kind === 'ok' && f.areaM2).toBeCloseTo(2500, 1);
  });

  it('concave parcel: area is exact where the outline spans the notch', () => {
    const f = footprintOf(rect(0, 0, 40, 40), lShape(), true);
    expect(f.kind === 'ok' && f.areaM2).toBeCloseTo(40 * 10 + 10 * 30, 1);
    expect(f.kind === 'ok' && f.untrimmedAreaM2).toBeCloseTo(1600, 1);
  });

  it('concave parcel: an outline wholly in the notch is empty even though its bounding box is inside the parcel box', () => {
    expect(footprintOf(rect(15, 15, 35, 35), lShape(), true).kind).toBe('empty');
  });

  it('concave outline (L) is clipped correctly by a convex parcel', () => {
    const outline = ringAt([[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]]);
    const f = footprintOf(outline, parcelRect(0, 0, 20, 20), true);
    expect(f.kind === 'ok' && f.untrimmedAreaM2).toBeCloseTo(500, 1);
    expect(f.kind === 'ok' && f.areaM2).toBeCloseTo(20 * 10 + 10 * 10, 1);
  });

  it('a MultiPolygon parcel clips against each part', () => {
    const parcel: PolygonGeometry = {
      type: 'MultiPolygon',
      coordinates: [[ringAt([[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]])], [ringAt([[20, 0], [30, 0], [30, 10], [20, 10], [20, 0]])]],
    };
    const f = footprintOf(rect(5, 0, 25, 10), parcel, true);
    expect(f.kind === 'ok' && f.areaM2).toBeCloseTo(100, 2);
  });

  it('is independent of outline winding', () => {
    const a = footprintOf(rect(40, 10, 60, 20), parcelRect(0, 0, 50, 50), true);
    const b = footprintOf([...rect(40, 10, 60, 20)].reverse(), parcelRect(0, 0, 50, 50), true);
    expect(a.kind === 'ok' && b.kind === 'ok' && a.areaM2).toBeCloseTo(b.kind === 'ok' ? b.areaM2 : -1, 6);
  });
});

describe('footprintOf limits are surfaced, never a wrong area', () => {
  it('parcels with holes are unsupported when trimming', () => {
    const parcel: PolygonGeometry = {
      type: 'Polygon',
      coordinates: [ringAt([[0, 0], [50, 0], [50, 50], [0, 50], [0, 0]]), ringAt([[20, 20], [30, 20], [30, 30], [20, 30], [20, 20]])],
    };
    expect(footprintOf(rect(5, 5, 15, 15), parcel, true)).toMatchObject({ kind: 'unsupported' });
    expect(footprintOf(rect(5, 5, 15, 15), parcel, false).kind).toBe('ok');
  });

  it('a self-intersecting parcel is unsupported', () => {
    const bow: PolygonGeometry = { type: 'Polygon', coordinates: [ringAt([[0, 0], [20, 20], [20, 0], [0, 20], [0, 0]])] };
    expect(footprintOf(rect(2, 2, 6, 6), bow, true)).toMatchObject({ kind: 'unsupported' });
  });

  it('no parcel geometry is unsupported when trimming', () => {
    expect(footprintOf(rect(0, 0, 5, 5), null, true)).toMatchObject({ kind: 'unsupported' });
  });

  it('a degenerate (zero-area) outline trimmed is empty', () => {
    const flat = ringAt([[0, 0], [10, 0], [20, 0]]);
    expect(footprintOf(flat, parcelRect(-5, -5, 50, 50), true).kind).toBe('empty');
  });
});

describe('triangulate', () => {
  const areaSum = (ring: Metres[]) => (triangulate(ring) ?? []).reduce((s, t) => s + signedAreaM(t), 0);

  it('splits a concave L into triangles with the same total area', () => {
    const l: Metres[] = [[0, 0], [40, 0], [40, 10], [10, 10], [10, 40], [0, 40]];
    expect(triangulate(l)).toHaveLength(4);
    expect(areaSum(l)).toBeCloseTo(signedAreaM(l), 6);
  });

  it('handles clockwise input, a closing duplicate point and collinear vertices', () => {
    const sq: Metres[] = [[0, 0], [0, 10], [5, 10], [10, 10], [10, 0], [0, 0]];
    expect(areaSum(sq)).toBeCloseTo(100, 6);
  });

  it('returns null for fewer than three distinct points', () => {
    expect(triangulate([[0, 0], [1, 1]])).toBeNull();
  });

  it('at() round trips through the projection', () => {
    expect(project(at(3, 4))[0]).toBeCloseTo(3, 6);
  });
});
