import type { PolygonGeometry, Position } from '../geo';
import { insideRing, selfIntersects, signedAreaM } from './clip';
import { segmentDistance } from './measure';
import { localProjector, type Metres } from './projection';
import {
  MIN_OUTLINE_AREA_M2,
  MIN_PUSH_PULL_EDGE_M,
  PUSH_PULL_BISECTION_PASSES,
  PUSH_PULL_BOUNDARY_CLEARANCE_M,
  PUSH_PULL_BOUNDARY_TOLERANCE_M,
  PUSH_PULL_CLAMP_BACKOFF_FRACTION,
  PUSH_PULL_PARALLEL_MIN_SIN,
} from './tolerances';

export type PullClamp = 'none' | 'boundary' | 'min-size' | 'building' | 'setback';

export interface PushPullResult {
  ring: Position[];
  offsetM: number;
  clamped: PullClamp;
}

const dot = (a: Metres, b: Metres) => a[0] * b[0] + a[1] * b[1];
const cross2 = (a: Metres, b: Metres) => a[0] * b[1] - a[1] * b[0];
const minus = (a: Metres, b: Metres): Metres => [a[0] - b[0], a[1] - b[1]];
const length = (a: Metres) => Math.hypot(a[0], a[1]);

function outwardNormal(m: Metres[], i: number, area: number): Metres | null {
  const d = minus(m[(i + 1) % m.length], m[i]);
  const len = length(d);
  if (!(len > 0)) return null;
  const s = area >= 0 ? 1 : -1;
  return [(s * d[1]) / len, (-s * d[0]) / len];
}

export function edgeNormalOutward(ring: Position[], i: number): Metres | null {
  if (ring.length < 3 || !Number.isInteger(i) || i < 0 || i >= ring.length) return null;
  const { project } = localProjector(ring[0]);
  const m = ring.map(project);
  return outwardNormal(m, i, signedAreaM(m));
}

function intersect(p: Metres, d: Metres, q: Metres, e: Metres): Metres | null {
  const lenD = length(d);
  const lenE = length(e);
  if (!(lenD > 0) || !(lenE > 0)) return null;
  const den = cross2(d, e);
  if (Math.abs(den) < PUSH_PULL_PARALLEL_MIN_SIN * lenD * lenE) return null;
  const t = cross2(minus(q, p), e) / den;
  return [p[0] + t * d[0], p[1] + t * d[1]];
}

function moveEdge(m: Metres[], i: number, offsetM: number, normal: Metres): Metres[] | null {
  const n = m.length;
  const prev = m[(i + n - 1) % n];
  const a = m[i];
  const j = (i + 1) % n;
  const b = m[j];
  const next = m[(i + 2) % n];
  const d = minus(b, a);
  const p: Metres = [a[0] + offsetM * normal[0], a[1] + offsetM * normal[1]];
  const va = intersect(p, d, prev, minus(a, prev));
  const vb = intersect(p, d, b, minus(next, b));
  if (!va || !vb) return null;
  const out = m.slice();
  out[i] = va;
  out[j] = vb;
  return out;
}

export function canPushPullEdge(ring: Position[], i: number): boolean {
  if (ring.length < 3 || !Number.isInteger(i) || i < 0 || i >= ring.length) return false;
  const { project } = localProjector(ring[0]);
  const m = ring.map(project);
  const normal = outwardNormal(m, i, signedAreaM(m));
  return normal !== null && moveEdge(m, i, 0, normal) !== null;
}

function validShape(after: Metres[], areaBefore: number): boolean {
  const n = after.length;
  if (!after.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))) return false;
  const area = signedAreaM(after);
  if (Math.sign(area) !== Math.sign(areaBefore) || Math.abs(area) < MIN_OUTLINE_AREA_M2) return false;
  for (let k = 0; k < n; k++) {
    if (length(minus(after[(k + 1) % n], after[k])) < MIN_PUSH_PULL_EDGE_M) return false;
  }
  return !selfIntersects(after);
}

function validRing(before: Metres[], after: Metres[], i: number, areaBefore: number): boolean {
  const n = after.length;
  if (!validShape(after, areaBefore)) return false;
  for (const k of [(i + n - 1) % n, i, (i + 1) % n]) {
    if (dot(minus(after[(k + 1) % n], after[k]), minus(before[(k + 1) % n], before[k])) <= 0) return false;
  }
  return true;
}

// A ring the clamp just produced sits within round-off of the clearance, and unproject then project can nudge it under; the "already inside" test gives that much slack.
const HELD_CLEARANCE_M = PUSH_PULL_BOUNDARY_CLEARANCE_M - PUSH_PULL_BOUNDARY_TOLERANCE_M;

function insideOuter(m: Metres[], outer: Metres[], clearanceM: number): boolean {
  if (!m.every((p) => insideRing(p, outer))) return false;
  for (let k = 0; k < m.length; k++) {
    const edge: [Metres, Metres] = [m[k], m[(k + 1) % m.length]];
    for (let j = 0; j < outer.length; j++) {
      if (segmentDistance(edge, [outer[j], outer[(j + 1) % outer.length]]) < clearanceM) return false;
    }
  }
  return true;
}

export function outersOf(parcel: PolygonGeometry, project: (p: Position) => Metres): Metres[][] {
  const polygons = parcel.type === 'Polygon' ? [parcel.coordinates as number[][][]] : (parcel.coordinates as number[][][][]);
  return polygons.map((poly) => poly[0].map((c) => project([c[0], c[1]])));
}

export function ringInsideParcel(ring: Position[], parcel: PolygonGeometry): boolean {
  if (ring.length < 3) return false;
  const { project } = localProjector(ring[0]);
  const m = ring.map(project);
  return outersOf(parcel, project).some((outer) => insideOuter(m, outer, HELD_CLEARANCE_M));
}

function largestPassing(hi: number, passes: (t: number) => boolean): number {
  let lo = 0;
  let top = hi;
  for (let k = 0; k < PUSH_PULL_BISECTION_PASSES; k++) {
    const mid = (lo + top) / 2;
    if (passes(mid)) lo = mid;
    else top = mid;
  }
  return lo;
}

function clampToParcel(m: Metres[], parcel: PolygonGeometry, project: (p: Position) => Metres, t: number, build: (t: number) => Metres[] | null): { t: number; hit: boolean } {
  const outers = outersOf(parcel, project);
  const fits = (x: number) => {
    const r = build(x);
    return r !== null && outers.some((o) => insideOuter(r, o, PUSH_PULL_BOUNDARY_CLEARANCE_M));
  };
  if (!outers.some((o) => insideOuter(m, o, HELD_CLEARANCE_M))) return { t: 0, hit: true };
  if (!fits(t)) return { t: largestPassing(t, fits), hit: true };
  return { t, hit: false };
}

export function pushPullEdge(ring: Position[], i: number, offsetM: number, parcel: PolygonGeometry | null): PushPullResult | null {
  if (ring.length < 3 || !Number.isInteger(i) || i < 0 || i >= ring.length || !Number.isFinite(offsetM)) return null;
  const { project, unproject } = localProjector(ring[0]);
  const m = ring.map(project);
  const area = signedAreaM(m);
  const normal = outwardNormal(m, i, area);
  if (!normal || moveEdge(m, i, 0, normal) === null) return null;

  const sign = offsetM < 0 ? -1 : 1;
  const build = (t: number): Metres[] | null => {
    const moved = moveEdge(m, i, sign * t, normal);
    return moved && validRing(m, moved, i, area) ? moved : null;
  };

  let t = Math.abs(offsetM);
  let clamped: PullClamp = 'none';
  if (t > 0 && build(t) === null) {
    t = largestPassing(t, (x) => build(x) !== null);
    clamped = 'min-size';
  }
  if (t > 0 && sign > 0 && parcel) {
    const bounded = clampToParcel(m, parcel, project, t, build);
    if (bounded.hit) clamped = 'boundary';
    t = bounded.t;
  }

  const moved = t > 0 ? build(t) : null;
  const out = ring.map((p): Position => [p[0], p[1]]);
  if (moved) {
    const j = (i + 1) % ring.length;
    out[i] = unproject(moved[i]);
    out[j] = unproject(moved[j]);
  }
  return { ring: out, offsetM: moved ? sign * t : 0, clamped };
}

export function moveVertex(ring: Position[], i: number, target: Position, parcel: PolygonGeometry | null): PushPullResult | null {
  if (ring.length < 3 || !Number.isInteger(i) || i < 0 || i >= ring.length || !target.every(Number.isFinite)) return null;
  const { project, unproject } = localProjector(ring[0]);
  const m = ring.map(project);
  const area = signedAreaM(m);
  const from = m[i];
  const to = project(target);
  const travelM = length(minus(to, from));
  const build = (t: number): Metres[] | null => {
    const out = m.slice();
    out[i] = [from[0] + t * (to[0] - from[0]), from[1] + t * (to[1] - from[1])];
    return validShape(out, area) ? out : null;
  };

  let t = 1;
  let clamped: PullClamp = 'none';
  if (build(t) === null) {
    t = largestPassing(t, (x) => build(x) !== null) * (1 - PUSH_PULL_CLAMP_BACKOFF_FRACTION);
    clamped = 'min-size';
  }
  if (t > 0 && parcel) {
    const bounded = clampToParcel(m, parcel, project, t, build);
    if (bounded.hit) clamped = 'boundary';
    t = bounded.t;
  }

  const moved = t > 0 ? build(t) : null;
  const out = ring.map((p): Position => [p[0], p[1]]);
  if (moved) out[i] = unproject(moved[i]);
  return { ring: out, offsetM: moved ? t * travelM : 0, clamped };
}

export function hingeEdge(ring: Position[], edge: number, movingVertex: number, target: Position, parcel: PolygonGeometry | null): PushPullResult | null {
  const n = ring.length;
  if (!Number.isInteger(edge) || edge < 0 || edge >= n || (movingVertex !== edge && movingVertex !== (edge + 1) % n)) return null;
  return moveVertex(ring, movingVertex, target, parcel);
}

export function signedOffsetAlongNormalM(ring: Position[], i: number, startPoint: Position, currentPoint: Position): number {
  const normal = edgeNormalOutward(ring, i);
  if (!normal) return 0;
  const { project } = localProjector(ring[0]);
  return dot(minus(project(currentPoint), project(startPoint)), normal);
}

export function dragVertexTarget(ring: Position[], vertex: number, startPoint: Position, currentPoint: Position): Position {
  const { project, unproject } = localProjector(ring[0]);
  const v = project(ring[vertex]);
  const s = project(startPoint);
  const c = project(currentPoint);
  return unproject([v[0] + c[0] - s[0], v[1] + c[1] - s[1]]);
}
