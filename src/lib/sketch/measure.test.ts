import { describe, expect, it } from 'vitest';
import { measureSketch, polygonAreaM2, segmentDistance } from './measure';
import { at, parcelRect, ringAt } from './testGeo';

const parcel = parcelRect(0, 0, 40, 60);

describe('measureSketch', () => {
  it('width is the east-west extent and length the north-south extent in metres', () => {
    const m = measureSketch(ringAt([[10, 10], [30, 10], [30, 40], [10, 40]]), true, parcel)!;
    expect(m.widthM).toBeCloseTo(20, 1);
    expect(m.lengthM).toBeCloseTo(30, 1);
  });

  it('measures a rotated outline by its axis-aligned extents, not its edge lengths', () => {
    const m = measureSketch(ringAt([[20, 10], [30, 20], [20, 30], [10, 20]]), true, parcel)!;
    expect(m.widthM).toBeCloseTo(20, 1);
    expect(m.lengthM).toBeCloseTo(20, 1);
  });

  it('gives the nearest distance to the parcel boundary for an inside outline', () => {
    const m = measureSketch(ringAt([[3, 10], [30, 10], [30, 40], [3, 40]]), true, parcel)!;
    expect(m.within).toBe(true);
    expect(m.minBoundaryM).toBeCloseTo(3, 1);
    expect(m.outsideVertices).toBe(0);
  });

  it('measures from an edge, not just vertices', () => {
    const m = measureSketch(ringAt([[10, 10], [30, 10], [30, 40], [10, 40]]), true, parcelRect(0, -50, 40, 60))!;
    expect(m.minBoundaryM).toBeCloseTo(10, 1);
  });

  it('reports an outline poking outside the parcel and does not clip it', () => {
    const m = measureSketch(ringAt([[10, 10], [48, 10], [48, 40], [10, 40]]), true, parcel)!;
    expect(m.within).toBe(false);
    expect(m.outsideVertices).toBe(2);
    expect(m.maxOutsideM).toBeCloseTo(8, 1);
    expect(m.widthM).toBeCloseTo(38, 1);
  });

  it('flags an outline whose edge crosses the boundary even if every vertex is inside', () => {
    const concave: [number, number][] = [[0, 0], [40, 0], [40, 60], [30, 60], [30, 20], [10, 20], [10, 60], [0, 60]];
    const notch = { type: 'Polygon' as const, coordinates: [ringAt([...concave, [0, 0]])] };
    const m = measureSketch(ringAt([[5, 30], [35, 30], [35, 50], [5, 50]]), true, notch)!;
    expect(m.outsideVertices).toBe(0);
    expect(m.within).toBe(false);
    expect(m.minBoundaryM).toBe(0);
  });

  it('treats a parcel hole as outside', () => {
    const outer = ringAt([[0, 0], [40, 0], [40, 60], [0, 60], [0, 0]]);
    const hole = ringAt([[15, 20], [15, 40], [25, 40], [25, 20], [15, 20]]);
    const m = measureSketch([at(20, 30)], false, { type: 'Polygon', coordinates: [outer, hole] })!;
    expect(m.outsideVertices).toBe(1);
  });

  it('handles MultiPolygon parcels', () => {
    const a = parcelRect(0, 0, 10, 10).coordinates as number[][][];
    const b = parcelRect(50, 0, 60, 10).coordinates as number[][][];
    const m = measureSketch(ringAt([[52, 2], [58, 2], [58, 8]]), true, { type: 'MultiPolygon', coordinates: [a, b] })!;
    expect(m.within).toBe(true);
    expect(m.minBoundaryM).toBeCloseTo(2, 1);
  });

  it('while drawing an open path reports the current segment length', () => {
    const m = measureSketch(ringAt([[10, 10], [10, 20], [25, 20]]), false, parcel)!;
    expect(m.segmentM).toBeCloseTo(15, 1);
    expect(measureSketch(ringAt([[10, 10], [20, 10], [20, 20]]), true, parcel)!.segmentM).toBeNull();
  });

  it('measures a single point', () => {
    const m = measureSketch([at(5, 30)], false, parcel)!;
    expect(m.widthM).toBe(0);
    expect(m.minBoundaryM).toBeCloseTo(5, 1);
  });

  it('returns null with no points', () => {
    expect(measureSketch([], false, parcel)).toBeNull();
  });
});

describe('helpers', () => {
  it('segmentDistance is zero for crossing segments and the gap otherwise', () => {
    expect(segmentDistance([[0, 0], [10, 10]], [[0, 10], [10, 0]])).toBe(0);
    expect(segmentDistance([[0, 0], [10, 0]], [[0, 4], [10, 4]])).toBeCloseTo(4, 6);
  });

  it('polygonAreaM2 gives square metres', () => {
    expect(polygonAreaM2(ringAt([[0, 0], [10, 0], [10, 20], [0, 20]]))).toBeCloseTo(200, 0);
  });
});

describe('measureSketch in a street frame', () => {
  const DEG = Math.PI / 180;
  const turn = (pts: [number, number][], deg: number): [number, number][] => {
    const c = Math.cos(deg * DEG);
    const s = Math.sin(deg * DEG);
    return pts.map(([x, y]): [number, number] => [x * c - y * s, x * s + y * c]);
  };

  it('a quarter turn swaps width and length', () => {
    const m = measureSketch(ringAt([[10, 10], [30, 10], [30, 40], [10, 40]]), true, parcel, { angleRad: Math.PI / 2 })!;
    expect(m.widthM).toBeCloseTo(30, 1);
    expect(m.lengthM).toBeCloseTo(20, 1);
  });

  it('measures a rotated building along the frame, not the compass axes', () => {
    const box = turn([[-10, -15], [10, -15], [10, 15], [-10, 15]], 30).map(([x, y]) => [x + 20, y + 30] as [number, number]);
    const aligned = measureSketch(ringAt(box), true, parcel, { angleRad: 30 * DEG })!;
    expect(aligned.widthM).toBeCloseTo(20, 1);
    expect(aligned.lengthM).toBeCloseTo(30, 1);
    const compass = measureSketch(ringAt(box), true, parcel)!;
    expect(compass.widthM).toBeGreaterThan(aligned.widthM + 5);
  });

  it('treats the frame direction as a line: an angle and its opposite give the same extents', () => {
    const pts = ringAt([[10, 10], [30, 10], [30, 40], [10, 40]]);
    const a = measureSketch(pts, true, parcel, { angleRad: 20 * DEG })!;
    const b = measureSketch(pts, true, parcel, { angleRad: 200 * DEG })!;
    expect(b.widthM).toBeCloseTo(a.widthM, 6);
    expect(b.lengthM).toBeCloseTo(a.lengthM, 6);
  });

  it('leaves boundary distance, within and outside counts unchanged by the frame', () => {
    const pts = ringAt([[10, 10], [48, 10], [48, 40], [10, 40]]);
    const base = measureSketch(pts, true, parcel)!;
    for (const deg of [15, 45, 90, 137]) {
      const m = measureSketch(pts, true, parcel, { angleRad: deg * DEG })!;
      expect(m.minBoundaryM).toBeCloseTo(base.minBoundaryM, 9);
      expect(m.within).toBe(base.within);
      expect(m.outsideVertices).toBe(base.outsideVertices);
      expect(m.maxOutsideM).toBeCloseTo(base.maxOutsideM, 9);
      expect(m.segmentM).toBe(base.segmentM);
    }
  });

  it('a single point has zero width and length in any frame', () => {
    const m = measureSketch([at(5, 30)], false, parcel, { angleRad: 1 })!;
    expect(m.widthM).toBe(0);
    expect(m.lengthM).toBe(0);
  });
});
