import type { Position, PolygonGeometry } from '../geo';
import { localProjector, type Metres } from './projection';
import { RECTANGLE_ANGLE_EPSILON_DEG, RECTANGLE_SIDE_EPSILON_FRACTION, STREET_ALIGNED_RECTANGLE_DEG } from './tolerances';

export interface Measure {
  widthM: number;
  lengthM: number;
  segmentM: number | null;
  minBoundaryM: number;
  within: boolean;
  outsideVertices: number;
  maxOutsideM: number;
}

type Segment = [Metres, Metres];

function polygonsOf(geometry: PolygonGeometry): number[][][][] {
  return geometry.type === 'Polygon' ? [geometry.coordinates as number[][][]] : (geometry.coordinates as number[][][][]);
}

export function parcelCentre(parcel: PolygonGeometry): Position {
  return centre(polygonsOf(parcel));
}

function centre(polygons: number[][][][]): Position {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const ring of polygons.flat()) {
    for (const [x, y] of ring) {
      w = Math.min(w, x);
      e = Math.max(e, x);
      s = Math.min(s, y);
      n = Math.max(n, y);
    }
  }
  return [(w + e) / 2, (s + n) / 2];
}

function ringSegments(ring: Metres[], closed: boolean): Segment[] {
  if (ring.length === 1) return [[ring[0], ring[0]]];
  const out: Segment[] = [];
  for (let i = 0; i + 1 < ring.length; i++) out.push([ring[i], ring[i + 1]]);
  if (closed && ring.length > 2) out.push([ring[ring.length - 1], ring[0]]);
  return out;
}

export function pointSegmentDistance(p: Metres, [a, b]: Segment): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function cross(o: Metres, a: Metres, b: Metres): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function segmentsCross([a, b]: Segment, [c, d]: Segment): boolean {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

export function segmentDistance(s: Segment, t: Segment): number {
  if (segmentsCross(s, t)) return 0;
  return Math.min(
    pointSegmentDistance(s[0], t),
    pointSegmentDistance(s[1], t),
    pointSegmentDistance(t[0], s),
    pointSegmentDistance(t[1], s),
  );
}

function insideRing(p: Metres, ring: Metres[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function polygonAreaM2(points: Position[]): number {
  if (points.length < 3) return 0;
  const { project } = localProjector(points[0]);
  const m = points.map(project);
  let sum = 0;
  for (let i = 0; i < m.length; i++) {
    const [x1, y1] = m[i];
    const [x2, y2] = m[(i + 1) % m.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

export interface Frame {
  angleRad: number;
}

export const AXIS_FRAME: Frame = { angleRad: 0 };

export function measureSketch(points: Position[], closed: boolean, parcel: PolygonGeometry, frame: Frame = AXIS_FRAME): Measure | null {
  if (points.length === 0) return null;
  const polygons = polygonsOf(parcel);
  const { project } = localProjector(centre(polygons));
  const pts = points.map(project);
  const parcelRings = polygons.map((poly) => poly.map((ring) => ring.map((c) => project([c[0], c[1]]))));
  const boundary = parcelRings.flatMap((poly) => poly.flatMap((ring) => ringSegments(ring, false)));
  const outline = ringSegments(pts, closed);

  const [ux, uy] = [Math.cos(frame.angleRad), Math.sin(frame.angleRad)];
  const along = pts.map((p) => p[0] * ux + p[1] * uy);
  const across = pts.map((p) => -p[0] * uy + p[1] * ux);
  const last = outline[outline.length - 1];
  const segmentM = points.length > 1 && !closed ? Math.hypot(last[1][0] - last[0][0], last[1][1] - last[0][1]) : null;

  let minBoundaryM = Infinity;
  for (const s of outline) for (const b of boundary) minBoundaryM = Math.min(minBoundaryM, segmentDistance(s, b));

  const inParcel = (p: Metres) => parcelRings.some((poly) => insideRing(p, poly[0]) && !poly.slice(1).some((h) => insideRing(p, h)));
  const outsidePts = pts.filter((p) => !inParcel(p));
  const maxOutsideM = outsidePts.reduce((max, p) => Math.max(max, Math.min(...boundary.map((b) => pointSegmentDistance(p, b)))), 0);

  return {
    widthM: Math.max(...along) - Math.min(...along),
    lengthM: Math.max(...across) - Math.min(...across),
    segmentM,
    minBoundaryM,
    within: outsidePts.length === 0 && minBoundaryM > 0,
    outsideVertices: outsidePts.length,
    maxOutsideM,
  };
}

export function isAlignedRectangle(ring: Position[], axisRad: number): boolean {
  const open = ring.length === 5 && ring[0][0] === ring[4][0] && ring[0][1] === ring[4][1] ? ring.slice(0, 4) : ring;
  if (open.length !== 4) return false;
  const { project } = localProjector(open[0]);
  const m = open.map(project);
  const sides = m.map((p, i) => [m[(i + 1) % 4][0] - p[0], m[(i + 1) % 4][1] - p[1]] as Metres);
  const lens = sides.map(([x, y]) => Math.hypot(x, y));
  if (Math.min(...lens) === 0) return false;
  const similar = (a: number, b: number) => Math.abs(a - b) <= RECTANGLE_SIDE_EPSILON_FRACTION * Math.max(a, b);
  if (!similar(lens[0], lens[2]) || !similar(lens[1], lens[3])) return false;
  const deg = (rad: number) => (rad * 180) / Math.PI;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = sides[i];
    const [bx, by] = sides[(i + 1) % 4];
    const angle = deg(Math.atan2(Math.abs(ax * by - ay * bx), ax * bx + ay * by));
    if (Math.abs(angle - 90) > RECTANGLE_ANGLE_EPSILON_DEG) return false;
  }
  const off = deg(Math.atan2(sides[0][1], sides[0][0]) - axisRad);
  const mod = ((off % 90) + 90) % 90;
  return Math.min(mod, 90 - mod) <= STREET_ALIGNED_RECTANGLE_DEG;
}
