import { describe, expect, it } from 'vitest';
import { footprintOf, signedAreaM, triangulate } from './clip';
import { massCollection } from '../../map/mass';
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

describe('trim to boundary with an outline that crosses the parcel boundary', () => {
  const inParcelOrOn = (p: [number, number], ring: Metres[]) => {
    const m = project(p);
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > m[1] !== yj > m[1] && m[0] < ((xj - xi) * (m[1] - yi)) / (yj - yi) + xi) inside = !inside;
    }
    if (inside) return true;
    return ring.some((a, i) => {
      const b = ring[(i + 1) % ring.length];
      const t = Math.max(0, Math.min(1, ((m[0] - a[0]) * (b[0] - a[0]) + (m[1] - a[1]) * (b[1] - a[1])) / ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2)));
      return Math.hypot(m[0] - (a[0] + t * (b[0] - a[0])), m[1] - (a[1] + t * (b[1] - a[1]))) < 1e-4;
    });
  };
  const rectRing: Metres[] = [[0, 0], [30, 0], [30, 50], [0, 50]];
  const lRing: Metres[] = [[0, 0], [40, 0], [40, 10], [10, 10], [10, 40], [0, 40]];
  const rectParcel = (): PolygonGeometry => ({ type: 'Polygon', coordinates: [ringAt([...rectRing, rectRing[0]])] });
  const lParcel = (): PolygonGeometry => ({ type: 'Polygon', coordinates: [ringAt([...lRing, lRing[0]])] });

  const cases: { name: string; parcel: PolygonGeometry; ring: Metres[]; outline: [number, number][]; trimmed: number; untrimmed: number }[] = [
    { name: 'rectangular parcel, outline over the east edge', parcel: rectParcel(), ring: rectRing, outline: rect(20, 10, 45, 30), trimmed: 10 * 20, untrimmed: 25 * 20 },
    { name: 'rectangular parcel, outline over a corner', parcel: rectParcel(), ring: rectRing, outline: rect(20, 40, 40, 60), trimmed: 10 * 10, untrimmed: 400 },
    { name: 'concave parcel, outline over the reflex edge', parcel: lParcel(), ring: lRing, outline: rect(0, 0, 25, 25), trimmed: 25 * 10 + 10 * 15, untrimmed: 625 },
    { name: 'concave parcel, outline over the outer edge', parcel: lParcel(), ring: lRing, outline: rect(30, 5, 50, 15), trimmed: 10 * 5, untrimmed: 200 },
  ];

  for (const c of cases) {
    it(`${c.name}: trimmed area is smaller, rings stay inside the parcel, and the mass is clipped`, () => {
      const f = footprintOf(c.outline, c.parcel, true);
      expect(f.kind).toBe('ok');
      if (f.kind !== 'ok') return;
      expect(f.trimmed).toBe(true);
      expect(f.untrimmedAreaM2).toBeCloseTo(c.untrimmed, 2);
      expect(f.areaM2).toBeCloseTo(c.trimmed, 2);
      expect(f.areaM2).toBeLessThan(f.untrimmedAreaM2);
      for (const ring of f.rings) for (const p of ring) expect(inParcelOrOn(p, c.ring)).toBe(true);

      const mass = massCollection(f.rings, 1, 12);
      expect(mass.features).toHaveLength(f.rings.length);
      let massArea = 0;
      for (const feature of mass.features) {
        const coords = feature.geometry.coordinates[0];
        expect(coords[0]).toEqual(coords[coords.length - 1]);
        for (const p of coords) expect(inParcelOrOn(p, c.ring)).toBe(true);
        massArea += Math.abs(signedAreaM(coords.slice(0, -1).map(project)));
      }
      expect(massArea).toBeCloseTo(c.trimmed, 2);
    });

    it(`${c.name}: same result for a clockwise parcel ring`, () => {
      const cw: PolygonGeometry = { type: 'Polygon', coordinates: [[...(c.parcel.coordinates[0] as number[][])].reverse()] };
      const f = footprintOf(c.outline, cw, true);
      expect(f.kind === 'ok' && f.areaM2).toBeCloseTo(c.trimmed, 2);
    });
  }

  it('is unaffected by the sketch frame: a rotated outline in a rotated parcel keeps the same clipped area', () => {
    const turn = (pts: Metres[], deg: number): Metres[] => {
      const c = Math.cos((deg * Math.PI) / 180);
      const s = Math.sin((deg * Math.PI) / 180);
      return pts.map(([x, y]): Metres => [x * c - y * s, x * s + y * c]);
    };
    for (const deg of [0, 17, 90, 133]) {
      const parcel: PolygonGeometry = { type: 'Polygon', coordinates: [ringAt([...turn(lRing, deg), turn(lRing, deg)[0]])] };
      const outline = ringAt(turn([[0, 0], [25, 0], [25, 25], [0, 25]], deg));
      const f = footprintOf(outline, parcel, true);
      expect(f.kind === 'ok' && f.areaM2).toBeCloseTo(400, 1);
      expect(f.kind === 'ok' && f.untrimmedAreaM2).toBeCloseTo(625, 1);
    }
  });

  it('an outline that closes back on its first point trims like an open ring', () => {
    const open = rect(20, 10, 45, 30);
    const closedRing = [...open, open[0]];
    const a = footprintOf(open, rectParcel(), true);
    const b = footprintOf(closedRing, rectParcel(), true);
    expect(a.kind === 'ok' && b.kind === 'ok' && b.areaM2).toBeCloseTo(a.kind === 'ok' ? a.areaM2 : -1, 6);
  });

  it('keeps the whole outline when it sits flush on a parcel edge and the parcel has extra collinear vertices', () => {
    const parcel: PolygonGeometry = {
      type: 'Polygon',
      coordinates: [ringAt([[0, 0], [15, 0], [30, 0], [30, 25], [30, 50], [0, 50], [0, 0]])],
    };
    const f = footprintOf(rect(0, 10, 30, 30), parcel, true);
    expect(f.kind === 'ok' && f.areaM2).toBeCloseTo(600, 2);
    expect(f.kind === 'ok' && f.untrimmedAreaM2).toBeCloseTo(600, 2);
  });

  it('clips an outline that crosses a parcel edge carrying extra collinear vertices', () => {
    const parcel: PolygonGeometry = {
      type: 'Polygon',
      coordinates: [ringAt([[0, 0], [15, 0], [30, 0], [30, 25], [30, 50], [0, 50], [0, 0]])],
    };
    const f = footprintOf(rect(20, 20, 40, 40), parcel, true);
    expect(f.kind === 'ok' && f.areaM2).toBeCloseTo(200, 2);
  });
});

describe('footprintOf with a courtyard', () => {
  const block = rect(0, 0, 30, 20);
  const yard = rect(10, 5, 20, 15);

  it('subtracts the courtyard from the area and keeps it as a hole of the mass', () => {
    const f = footprintOf(block, parcelRect(-10, -10, 50, 50), true, [yard]);
    expect(f.kind === 'ok' && f.areaM2).toBeCloseTo(500, 1);
    if (f.kind !== 'ok') return;
    expect(f.holes).toHaveLength(1);
    expect(massCollection(f.rings, 2, 3, f.holes).features[0].geometry.coordinates).toHaveLength(2);
  });

  it('a courtyard that no longer sits inside the outline is ignored', () => {
    const f = footprintOf(block, null, false, [rect(40, 5, 45, 10)]);
    expect(f.kind === 'ok' && f.areaM2).toBeCloseTo(600, 1);
    expect(f.kind === 'ok' && f.holes).toBeUndefined();
  });

  it('trimmed by the parcel, the courtyard is still left out of the area', () => {
    const f = footprintOf(block, parcelRect(0, 0, 25, 25), true, [yard]);
    expect(f).toMatchObject({ kind: 'ok', trimmed: true });
    expect(f.kind === 'ok' && f.areaM2).toBeCloseTo(25 * 20 - 100, 1);
  });

  it('trimmed through the courtyard, only the courtyard part inside the parcel is left out', () => {
    const f = footprintOf(block, parcelRect(0, 0, 15, 25), true, [yard]);
    expect(f.kind === 'ok' && f.areaM2).toBeCloseTo(15 * 20 - 5 * 10, 1);
  });
});

