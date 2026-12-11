import type { PolygonGeometry, Position } from '../geo';
import { localProjector, type Metres } from './projection';

export type Footprint =
  | { kind: 'ok'; rings: Position[][]; holes?: Position[][]; areaM2: number; untrimmedAreaM2: number; trimmed: boolean }
  | { kind: 'empty'; untrimmedAreaM2: number }
  | { kind: 'unsupported'; reason: string; untrimmedAreaM2: number };

const EPS = 1e-9;
const MIN_AREA_M2 = 1e-6;

export function signedAreaM(ring: Metres[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

const cross = (o: Metres, a: Metres, b: Metres) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

function counterClockwise(ring: Metres[]): Metres[] {
  return signedAreaM(ring) < 0 ? [...ring].reverse() : ring;
}

function openRing(ring: Metres[]): Metres[] {
  const last = ring[ring.length - 1];
  const first = ring[0];
  return ring.length > 1 && Math.abs(last[0] - first[0]) < EPS && Math.abs(last[1] - first[1]) < EPS ? ring.slice(0, -1) : ring;
}

function dropCollinear(ring: Metres[]): Metres[] {
  let r = ring;
  for (let changed = true; changed && r.length > 3; ) {
    changed = false;
    for (let i = 0; i < r.length; i++) {
      const prev = r[(i + r.length - 1) % r.length];
      const next = r[(i + 1) % r.length];
      const dup = Math.hypot(r[i][0] - prev[0], r[i][1] - prev[1]) < EPS;
      if (dup || Math.abs(cross(prev, r[i], next)) < EPS) {
        r = r.filter((_, k) => k !== i);
        changed = true;
        break;
      }
    }
  }
  return r;
}

function inTriangle(p: Metres, a: Metres, b: Metres, c: Metres): boolean {
  return cross(a, b, p) >= -EPS && cross(b, c, p) >= -EPS && cross(c, a, p) >= -EPS;
}

export function triangulate(ringIn: Metres[]): Metres[][] | null {
  const ring = dropCollinear(counterClockwise(openRing(ringIn)));
  if (ring.length < 3) return null;
  const idx = ring.map((_, i) => i);
  const triangles: Metres[][] = [];
  let guard = ring.length * ring.length;
  while (idx.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let k = 0; k < idx.length; k++) {
      const a = ring[idx[(k + idx.length - 1) % idx.length]];
      const b = ring[idx[k]];
      const c = ring[idx[(k + 1) % idx.length]];
      if (cross(a, b, c) <= EPS) continue;
      const blocked = idx.some((j) => {
        const p = ring[j];
        return p !== a && p !== b && p !== c && inTriangle(p, a, b, c);
      });
      if (blocked) continue;
      triangles.push([a, b, c]);
      idx.splice(k, 1);
      clipped = true;
      break;
    }
    if (!clipped) return null;
  }
  if (idx.length !== 3) return null;
  triangles.push(idx.map((j) => ring[j]));
  return triangles;
}

function clipToConvex(subject: Metres[], window: Metres[]): Metres[] {
  let output = subject;
  for (let i = 0; i < window.length && output.length > 0; i++) {
    const a = window[i];
    const b = window[(i + 1) % window.length];
    const input = output;
    output = [];
    for (let j = 0; j < input.length; j++) {
      const cur = input[j];
      const prev = input[(j + input.length - 1) % input.length];
      const curIn = cross(a, b, cur) >= -EPS;
      const prevIn = cross(a, b, prev) >= -EPS;
      if (curIn !== prevIn) {
        const dc = cross(a, b, cur);
        const dp = cross(a, b, prev);
        const t = dp / (dp - dc);
        output.push([prev[0] + t * (cur[0] - prev[0]), prev[1] + t * (cur[1] - prev[1])]);
      }
      if (curIn) output.push(cur);
    }
  }
  return output;
}

function segmentsTouch(a: Metres, b: Metres, c: Metres, d: Metres): boolean {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  if (((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))) return true;
  const near = (p: Metres, q: Metres, r: Metres) =>
    Math.abs(cross(p, q, r)) <= EPS &&
    r[0] >= Math.min(p[0], q[0]) - EPS && r[0] <= Math.max(p[0], q[0]) + EPS &&
    r[1] >= Math.min(p[1], q[1]) - EPS && r[1] <= Math.max(p[1], q[1]) + EPS;
  return near(c, d, a) || near(c, d, b) || near(a, b, c) || near(a, b, d);
}

export function insideRing(p: Metres, ring: Metres[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function strictlyInside(outline: Metres[], parcel: Metres[]): boolean {
  if (!outline.every((p) => insideRing(p, parcel))) return false;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    for (let j = 0; j < parcel.length; j++) {
      if (segmentsTouch(a, b, parcel[j], parcel[(j + 1) % parcel.length])) return false;
    }
  }
  return true;
}

export function selfIntersects(ring: Metres[]): boolean {
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsTouch(ring[i], ring[(i + 1) % n], ring[j], ring[(j + 1) % n])) return true;
    }
  }
  return false;
}

function polygonsOf(g: PolygonGeometry): number[][][][] {
  return g.type === 'Polygon' ? [g.coordinates as number[][][]] : (g.coordinates as number[][][][]);
}

function centreOf(points: Position[]): Position {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

function nearestVisible(outer: Metres[], from: Metres, hole: Metres[]): number {
  const order = outer.map((_, i) => i).sort((i, j) => Math.hypot(outer[i][0] - from[0], outer[i][1] - from[1]) - Math.hypot(outer[j][0] - from[0], outer[j][1] - from[1]));
  const blocked = (i: number) =>
    [outer, hole].some((ring) =>
      ring.some((a, k) => {
        const b = ring[(k + 1) % ring.length];
        return a !== outer[i] && b !== outer[i] && a !== from && b !== from && segmentsTouch(outer[i], from, a, b);
      }),
    );
  return order.find((i) => !blocked(i)) ?? order[0];
}

export function withHoles(outer: Metres[], holes: Metres[][]): Metres[] {
  let ring = counterClockwise(outer);
  for (const raw of holes) {
    const hole = [...counterClockwise(raw)].reverse();
    const h = hole.reduce((best, p, i) => (p[0] > hole[best][0] ? i : best), 0);
    const o = nearestVisible(ring, hole[h], hole);
    const around = [...hole.slice(h), ...hole.slice(0, h), hole[h]];
    ring = [...ring.slice(0, o + 1), ...around, ring[o], ...ring.slice(o + 1)];
  }
  return ring;
}

export function footprintOf(outline: Position[], parcel: PolygonGeometry | null, trim: boolean, holeRings: Position[][] = []): Footprint {
  const { project, unproject } = localProjector(centreOf(outline));
  const outer = counterClockwise(openRing(outline.map(project)));
  const holes = holeRings.map((h) => openRing(h.map(project))).filter((h) => h.length >= 3 && h.every((p) => insideRing(p, outer)));
  const kept = holes.length ? { holes: holes.map((h) => h.map(unproject)) } : {};
  const untrimmedAreaM2 = Math.abs(signedAreaM(outer)) - holes.reduce((sum, h) => sum + Math.abs(signedAreaM(h)), 0);
  if (!trim) return { kind: 'ok', rings: [outline], ...kept, areaM2: untrimmedAreaM2, untrimmedAreaM2, trimmed: false };
  if (!parcel) return { kind: 'unsupported', reason: 'The parcel boundary is not available, so the outline cannot be trimmed.', untrimmedAreaM2 };
  const subject = withHoles(outer, holes);

  const polygons = polygonsOf(parcel);
  if (polygons.some((poly) => poly.length > 1)) {
    return { kind: 'unsupported', reason: 'This parcel has a hole, which trimming does not handle. Turn trimming off.', untrimmedAreaM2 };
  }
  const outers = polygons.map((poly) => openRing(poly[0].map((c) => project([c[0], c[1]]))));
  if (untrimmedAreaM2 < MIN_AREA_M2) return { kind: 'empty', untrimmedAreaM2 };
  if (outers.some(selfIntersects)) {
    return { kind: 'unsupported', reason: 'The parcel boundary is self-intersecting, so the outline cannot be trimmed safely.', untrimmedAreaM2 };
  }

  if (outers.some((o) => strictlyInside(outer, o))) {
    return { kind: 'ok', rings: [outline], ...kept, areaM2: untrimmedAreaM2, untrimmedAreaM2, trimmed: false };
  }

  const pieces: Metres[][] = [];
  for (const outer of outers) {
    const triangles = triangulate(outer);
    if (!triangles) {
      return { kind: 'unsupported', reason: 'The parcel boundary is self-intersecting, so the outline cannot be trimmed safely.', untrimmedAreaM2 };
    }
    for (const t of triangles) {
      const piece = clipToConvex(subject, t);
      if (piece.length >= 3 && signedAreaM(piece) > MIN_AREA_M2) pieces.push(piece);
    }
  }
  if (pieces.length === 0) return { kind: 'empty', untrimmedAreaM2 };
  const areaM2 = pieces.reduce((sum, p) => sum + signedAreaM(p), 0);
  return { kind: 'ok', rings: pieces.map((p) => p.map(unproject)), areaM2, untrimmedAreaM2, trimmed: true };
}
