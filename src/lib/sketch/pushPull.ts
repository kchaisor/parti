import type { PolygonGeometry, Position } from '../geo';
import { insideRing, selfIntersects, signedAreaM } from './clip';
import { pointSegmentDistance } from './measure';
import { localProjector, type Metres } from './projection';
import {
  EDGE_HIT_MIN_LENGTH_PX,
  MIN_OUTLINE_AREA_M2,
  MIN_PUSH_PULL_EDGE_M,
  PUSH_PULL_BISECTION_PASSES,
  PUSH_PULL_BOUNDARY_TOLERANCE_M,
  PUSH_PULL_PARALLEL_MIN_SIN,
} from './tolerances';

export type PullClamp = 'none' | 'boundary' | 'min-size';

export interface PushPullResult {
  ring: Position[];
  offsetM: number;
  clamped: PullClamp;
}

interface Px {
  x: number;
  y: number;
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

function validRing(before: Metres[], after: Metres[], i: number, areaBefore: number): boolean {
  const n = after.length;
  if (!after.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))) return false;
  const area = signedAreaM(after);
  if (Math.sign(area) !== Math.sign(areaBefore) || Math.abs(area) < MIN_OUTLINE_AREA_M2) return false;
  for (let k = 0; k < n; k++) {
    if (length(minus(after[(k + 1) % n], after[k])) < MIN_PUSH_PULL_EDGE_M) return false;
  }
  for (const k of [(i + n - 1) % n, i, (i + 1) % n]) {
    if (dot(minus(after[(k + 1) % n], after[k]), minus(before[(k + 1) % n], before[k])) <= 0) return false;
  }
  return !selfIntersects(after);
}

function side(c: Metres, d: Metres, p: Metres): number {
  const len = length(minus(d, c));
  return len > 0 ? cross2(minus(d, c), minus(p, c)) / len : 0;
}

function properlyCross(a: Metres, b: Metres, c: Metres, d: Metres): boolean {
  const tol = PUSH_PULL_BOUNDARY_TOLERANCE_M;
  const opposite = (x: number, y: number) => (x > tol && y < -tol) || (x < -tol && y > tol);
  return opposite(side(c, d, a), side(c, d, b)) && opposite(side(a, b, c), side(a, b, d));
}

function insideOuter(m: Metres[], outer: Metres[]): boolean {
  const onOrIn = (p: Metres) =>
    insideRing(p, outer) || outer.some((q, k) => pointSegmentDistance(p, [q, outer[(k + 1) % outer.length]]) <= PUSH_PULL_BOUNDARY_TOLERANCE_M);
  if (!m.every(onOrIn)) return false;
  for (let k = 0; k < m.length; k++) {
    const a = m[k];
    const b = m[(k + 1) % m.length];
    for (let j = 0; j < outer.length; j++) {
      if (properlyCross(a, b, outer[j], outer[(j + 1) % outer.length])) return false;
    }
  }
  return true;
}

function outersOf(parcel: PolygonGeometry, project: (p: Position) => Metres): Metres[][] {
  const polygons = parcel.type === 'Polygon' ? [parcel.coordinates as number[][][]] : (parcel.coordinates as number[][][][]);
  return polygons.map((poly) => poly[0].map((c) => project([c[0], c[1]])));
}

export function ringInsideParcel(ring: Position[], parcel: PolygonGeometry): boolean {
  if (ring.length < 3) return false;
  const { project } = localProjector(ring[0]);
  const m = ring.map(project);
  return outersOf(parcel, project).some((outer) => insideOuter(m, outer));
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
    const outers = outersOf(parcel, project);
    const fits = (x: number) => {
      const r = build(x);
      return r !== null && outers.some((o) => insideOuter(r, o));
    };
    if (!outers.some((o) => insideOuter(m, o))) {
      t = 0;
      clamped = 'boundary';
    } else if (!fits(t)) {
      t = largestPassing(t, fits);
      clamped = 'boundary';
    }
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

export function hitTestEdge(ringScreen: Px[], pointer: Px, radiusPx: number): number | null {
  let best: number | null = null;
  let bestDist = Infinity;
  const n = ringScreen.length;
  for (let i = 0; i < n && n >= 2; i++) {
    const a = ringScreen[i];
    const b = ringScreen[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    if (!(Math.sqrt(len2) >= EDGE_HIT_MIN_LENGTH_PX)) continue;
    const u = Math.max(0, Math.min(1, ((pointer.x - a.x) * dx + (pointer.y - a.y) * dy) / len2));
    const dist = Math.hypot(pointer.x - (a.x + u * dx), pointer.y - (a.y + u * dy));
    if (dist <= radiusPx && dist < bestDist) {
      best = i;
      bestDist = dist;
    }
  }
  return best;
}

export function signedOffsetAlongNormalM(ring: Position[], i: number, startPoint: Position, currentPoint: Position): number {
  const normal = edgeNormalOutward(ring, i);
  if (!normal) return 0;
  const { project } = localProjector(ring[0]);
  return dot(minus(project(currentPoint), project(startPoint)), normal);
}
