import { describe, expect, it } from 'vitest';
import type { PolygonGeometry } from '../geo';
import { parcelEdges, streetEdgeBearing as bearingOf } from './streetEdge';
import { localProjector, type Metres } from './projection';
import { ORIGIN, parcelRect, ringAt } from './testGeo';

const streetEdgeBearing = (parcel: PolygonGeometry, neighbours: PolygonGeometry[]) => bearingOf(parcelEdges(parcel, neighbours));
const DEG = Math.PI / 180;
const poly = (pts: Metres[]): PolygonGeometry => ({ type: 'Polygon', coordinates: [ringAt([...pts, pts[0]])] });
const rotated = (cx: number, cy: number, w: number, h: number, deg: number): PolygonGeometry => {
  const c = Math.cos(deg * DEG);
  const s = Math.sin(deg * DEG);
  const corners: Metres[] = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
  return poly(corners.map(([x, y]): Metres => [cx + x * c - y * s, cy + x * s + y * c]));
};

const lot = parcelRect(0, 0, 15, 40);
const west = parcelRect(-15, 0, 0, 40);
const east = parcelRect(15, 0, 30, 40);
const north = parcelRect(0, 40, 15, 80);
const south = parcelRect(0, -40, 15, 0);

describe('streetEdgeBearing', () => {
  it('picks the free side of a lot with neighbours on three sides', () => {
    const r = streetEdgeBearing(lot, [west, east, north])!;
    expect(r.method).toBe('unshared-edge');
    expect(r.angleRad).toBeCloseTo(0, 6);
    expect(r.edgeLengthM).toBeCloseTo(15, 1);
  });

  it('picks a long free side when the street is on the east', () => {
    const r = streetEdgeBearing(lot, [west, north, south])!;
    expect(r.method).toBe('unshared-edge');
    expect(r.angleRad).toBeCloseTo(Math.PI / 2, 6);
    expect(r.edgeLengthM).toBeCloseTo(40, 1);
  });

  it('prefers the longest of several free edges on a corner lot', () => {
    const r = streetEdgeBearing(lot, [west, north])!;
    expect(r.method).toBe('unshared-edge');
    expect(r.edgeLengthM).toBeCloseTo(40, 1);
  });

  it('falls back to the longest edge with no neighbours', () => {
    const r = streetEdgeBearing(lot, [])!;
    expect(r.method).toBe('longest-edge');
    expect(r.edgeLengthM).toBeCloseTo(40, 1);
    expect(r.angleRad).toBeCloseTo(Math.PI / 2, 6);
  });

  it('falls back to the longest edge when neighbours touch no edge', () => {
    const far = parcelRect(200, 200, 215, 240);
    expect(streetEdgeBearing(lot, [far])!.method).toBe('longest-edge');
  });

  it('falls back to the longest edge when every edge is shared', () => {
    const r = streetEdgeBearing(lot, [west, east, north, south])!;
    expect(r.method).toBe('longest-edge');
    expect(r.edgeLengthM).toBeCloseTo(40, 1);
  });

  it('treats a neighbour edge split into several segments as shared', () => {
    const halves = [parcelRect(15, 0, 30, 20), parcelRect(15, 20, 30, 40)];
    const r = streetEdgeBearing(lot, [west, north, south, ...halves])!;
    expect(r.method).toBe('longest-edge');
  });

  it('does not treat a neighbour that covers only part of an edge as sharing it', () => {
    const r = streetEdgeBearing(lot, [west, north, south, parcelRect(15, 0, 30, 20)])!;
    expect(r.method).toBe('unshared-edge');
    expect(r.angleRad).toBeCloseTo(Math.PI / 2, 6);
  });

  it('does not treat a perpendicular neighbour edge touching the lot as shared', () => {
    const r = streetEdgeBearing(lot, [west, east, parcelRect(0, 40, 15, 41)])!;
    expect(r.method).toBe('unshared-edge');
    expect(r.edgeLengthM).toBeCloseTo(15, 1);
  });

  it('breaks a tie between equal free edges by the smaller line angle, whatever the ring start', () => {
    const square = (start: number): PolygonGeometry => {
      const pts: Metres[] = [[0, 0], [20, 0], [20, 20], [0, 20]];
      return poly([...pts.slice(start), ...pts.slice(0, start)]);
    };
    for (let i = 0; i < 4; i++) {
      const r = streetEdgeBearing(square(i), [])!;
      expect(r.angleRad).toBeCloseTo(0, 6);
    }
  });

  it('measures a rotated lot along its own edge', () => {
    const r = streetEdgeBearing(rotated(0, 0, 12, 36, 30), [])!;
    expect(r.edgeLengthM).toBeCloseTo(36, 1);
    expect(r.angleRad).toBeCloseTo(120 * DEG, 3);
  });

  it('finds the free side of a rotated lot with rotated neighbours', () => {
    const lotR = rotated(0, 0, 15, 40, 20);
    const c = Math.cos(20 * DEG);
    const s = Math.sin(20 * DEG);
    const step = (dx: number, dy: number): [number, number] => [dx * c - dy * s, dx * s + dy * c];
    const at = (dx: number, dy: number) => {
      const [x, y] = step(dx, dy);
      return rotated(x, y, 15, 40, 20);
    };
    const r = streetEdgeBearing(lotR, [at(-15, 0), at(15, 0), at(0, 40)])!;
    expect(r.method).toBe('unshared-edge');
    expect(r.edgeLengthM).toBeCloseTo(15, 1);
    expect(r.angleRad).toBeCloseTo(20 * DEG, 3);
  });

  it('uses the largest ring of a MultiPolygon', () => {
    const small = parcelRect(100, 100, 105, 103).coordinates as number[][][];
    const big = parcelRect(0, 0, 30, 10).coordinates as number[][][];
    const r = streetEdgeBearing({ type: 'MultiPolygon', coordinates: [small, big] }, [])!;
    expect(r.edgeLengthM).toBeCloseTo(30, 1);
    expect(r.angleRad).toBeCloseTo(0, 6);
  });

  it('accepts MultiPolygon neighbours', () => {
    const multi: PolygonGeometry = { type: 'MultiPolygon', coordinates: [west.coordinates as number[][][]] };
    const r = streetEdgeBearing(lot, [multi, east, north])!;
    expect(r.method).toBe('unshared-edge');
    expect(r.edgeLengthM).toBeCloseTo(15, 1);
  });

  it('returns null for degenerate parcels', () => {
    const { unproject } = localProjector(ORIGIN);
    const p = unproject([0, 0]);
    expect(streetEdgeBearing({ type: 'Polygon', coordinates: [[]] }, [])).toBeNull();
    expect(streetEdgeBearing({ type: 'Polygon', coordinates: [[p, p, p, p]] }, [])).toBeNull();
    expect(streetEdgeBearing({ type: 'Polygon', coordinates: [ringAt([[0, 0], [10, 0], [20, 0], [0, 0]])] }, [])).toBeNull();
  });

  it('ignores zero-length edges from repeated vertices', () => {
    const dup = { type: 'Polygon' as const, coordinates: [ringAt([[0, 0], [0, 0], [30, 0], [30, 10], [0, 10], [0, 0]])] };
    const r = streetEdgeBearing(dup, [])!;
    expect(r.edgeLengthM).toBeCloseTo(30, 1);
  });

  it('ignores stacked parcels that cover the same land when judging shared edges', () => {
    const stackedCopy = parcelRect(0, 0, 15, 40);
    const stackedInner = parcelRect(1, 1, 14, 39);
    const r = streetEdgeBearing(lot, [west, east, north, stackedCopy, stackedInner])!;
    expect(r.method).toBe('unshared-edge');
    expect(r.angleRad).toBeCloseTo(0, 6);
    expect(r.edgeLengthM).toBeCloseTo(15, 1);
  });
});
