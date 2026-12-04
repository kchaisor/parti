import type { Position } from '../geo';
import { localProjector, type Metres } from './projection';
import {
  FIXED_POINT_MAX_PASSES,
  MAX_AREA_CHANGE_FRACTION,
  MAX_VERTEX_SHIFT_M,
  MIN_EDGE_M,
  PARALLEL_LINES_MIN_SIN,
  PARALLEL_TOLERANCE_DEG,
  RECTANGLE_OPPOSITE_LENGTH_RATIO_MIN,
  RIGHT_ANGLE_TOLERANCE_DEG,
  SNAP_UNCHANGED_M,
} from './tolerances';

export type SnapKind = 'rectangle' | 'squared';

export interface Rationalised {
  ring: Position[];
  kind: SnapKind | 'none';
  changed: boolean;
}

const RAD = Math.PI / 180;
const HALF_TURN = Math.PI;
const QUARTER_TURN = Math.PI / 2;

const lineAngle = (a: Metres, b: Metres) => ((Math.atan2(b[1] - a[1], b[0] - a[0]) % HALF_TURN) + HALF_TURN) % HALF_TURN;
const lineDiff = (a: number, b: number) => {
  const d = Math.abs(a - b) % HALF_TURN;
  return Math.min(d, HALF_TURN - d);
};
const wrapHalfTurn = (a: number) => ((a % HALF_TURN) + HALF_TURN) % HALF_TURN;

function signedArea(pts: Metres[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

function centroid(pts: Metres[]): Metres {
  const a = signedArea(pts);
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    const w = x1 * y2 - x2 * y1;
    cx += (x1 + x2) * w;
    cy += (y1 + y2) * w;
  }
  return [cx / (6 * a), cy / (6 * a)];
}

function orient(o: Metres, a: Metres, b: Metres): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function onSegment(a: Metres, b: Metres, p: Metres): boolean {
  return Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);
}

function segmentsTouch(a: Metres, b: Metres, c: Metres, d: Metres): boolean {
  const d1 = orient(c, d, a);
  const d2 = orient(c, d, b);
  const d3 = orient(a, b, c);
  const d4 = orient(a, b, d);
  if (d1 * d2 < 0 && d3 * d4 < 0) return true;
  return (d1 === 0 && onSegment(c, d, a)) || (d2 === 0 && onSegment(c, d, b)) || (d3 === 0 && onSegment(a, b, c)) || (d4 === 0 && onSegment(a, b, d));
}

export function ringSelfIntersects(pts: Metres[]): boolean {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      if (segmentsTouch(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) return true;
    }
  }
  return false;
}

const edgeLengths = (pts: Metres[]) => pts.map((p, i) => Math.hypot(pts[(i + 1) % pts.length][0] - p[0], pts[(i + 1) % pts.length][1] - p[1]));

function intersectLines(p: Metres, ap: number, q: Metres, aq: number): Metres | null {
  const [dx1, dy1] = [Math.cos(ap), Math.sin(ap)];
  const [dx2, dy2] = [Math.cos(aq), Math.sin(aq)];
  const det = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(det) < PARALLEL_LINES_MIN_SIN) return null;
  const t = ((q[0] - p[0]) * dy2 - (q[1] - p[1]) * dx2) / det;
  return [p[0] + t * dx1, p[1] + t * dy1];
}

function squarePass(pts: Metres[]): Metres[] {
  const n = pts.length;
  const len = edgeLengths(pts);
  const angle = pts.map((p, i) => lineAngle(p, pts[(i + 1) % n]));
  const mid: Metres[] = pts.map((p, i) => [(p[0] + pts[(i + 1) % n][0]) / 2, (p[1] + pts[(i + 1) % n][1]) / 2]);

  const groupOf = new Array<number>(n).fill(-1);
  const groups: { angle: number; length: number }[] = [];
  const parallelTol = PARALLEL_TOLERANCE_DEG * RAD;
  for (const seed of [...angle.keys()].sort((a, b) => len[b] - len[a])) {
    if (groupOf[seed] >= 0) continue;
    let sx = 0;
    let sy = 0;
    let total = 0;
    const g = groups.length;
    for (let i = 0; i < n; i++) {
      if (groupOf[i] >= 0 || lineDiff(angle[i], angle[seed]) > parallelTol) continue;
      groupOf[i] = g;
      sx += len[i] * Math.cos(2 * angle[i]);
      sy += len[i] * Math.sin(2 * angle[i]);
      total += len[i];
    }
    groups.push({ angle: wrapHalfTurn(Math.atan2(sy, sx) / 2), length: total });
  }

  const links: Set<number>[] = groups.map(() => new Set());
  const rightTol = RIGHT_ANGLE_TOL_RAD;
  for (let i = 0; i < n; i++) {
    const prev = (i + n - 1) % n;
    if (Math.abs(lineDiff(angle[prev], angle[i]) - QUARTER_TURN) <= rightTol && groupOf[prev] !== groupOf[i]) {
      links[groupOf[prev]].add(groupOf[i]);
      links[groupOf[i]].add(groupOf[prev]);
    }
  }

  const parity = new Array<number>(groups.length).fill(-1);
  const frame = new Array<number | null>(groups.length).fill(null);
  for (let start = 0; start < groups.length; start++) {
    if (parity[start] >= 0 || links[start].size === 0) continue;
    const members = [start];
    parity[start] = 0;
    let consistent = true;
    for (let k = 0; k < members.length; k++) {
      for (const next of links[members[k]]) {
        if (parity[next] < 0) {
          parity[next] = 1 - parity[members[k]];
          members.push(next);
        } else if (parity[next] === parity[members[k]]) consistent = false;
      }
    }
    if (!consistent) continue;
    let sx = 0;
    let sy = 0;
    for (const g of members) {
      const sign = parity[g] === 0 ? 1 : -1;
      sx += sign * groups[g].length * Math.cos(2 * groups[g].angle);
      sy += sign * groups[g].length * Math.sin(2 * groups[g].angle);
    }
    const base = wrapHalfTurn(Math.atan2(sy, sx) / 2);
    for (const g of members) frame[g] = wrapHalfTurn(base + parity[g] * QUARTER_TURN);
  }

  const lineAngles = groupOf.map((g) => frame[g] ?? groups[g].angle);
  return pts.map((p, i) => intersectLines(mid[(i + n - 1) % n], lineAngles[(i + n - 1) % n], mid[i], lineAngles[i]) ?? p);
}

const RIGHT_ANGLE_TOL_RAD = RIGHT_ANGLE_TOLERANCE_DEG * RAD;

function maxShift(a: Metres[], b: Metres[]): number {
  return a.reduce((m, p, i) => Math.max(m, Math.hypot(p[0] - b[i][0], p[1] - b[i][1])), 0);
}

function toRectangle(pts: Metres[]): Metres[] | null {
  if (pts.length !== 4) return null;
  const len = edgeLengths(pts);
  const ratio = (a: number, b: number) => Math.min(a, b) / Math.max(a, b);
  if (ratio(len[0], len[2]) < RECTANGLE_OPPOSITE_LENGTH_RATIO_MIN || ratio(len[1], len[3]) < RECTANGLE_OPPOSITE_LENGTH_RATIO_MIN) return null;
  for (let i = 0; i < 4; i++) {
    const a = pts[(i + 3) % 4];
    const b = pts[i];
    const c = pts[(i + 1) % 4];
    const dot = ((a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1])) / (len[(i + 3) % 4] * len[i]);
    if (Math.abs(dot) > Math.sin(RIGHT_ANGLE_TOL_RAD)) return null;
  }
  let sx = 0;
  let sy = 0;
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % 4];
    const theta = Math.atan2(q[1] - p[1], q[0] - p[0]);
    sx += len[i] * Math.cos(4 * theta);
    sy += len[i] * Math.sin(4 * theta);
  });
  const phi = Math.atan2(sy, sx) / 4;
  const u: Metres = [Math.cos(phi), Math.sin(phi)];
  const v: Metres = [-u[1], u[0]];
  const first: Metres = [pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]];
  const alongU = Math.abs(first[0] * u[0] + first[1] * u[1]) >= Math.abs(first[0] * v[0] + first[1] * v[1]);
  const base = alongU ? u : v;
  const e0: Metres = first[0] * base[0] + first[1] * base[1] >= 0 ? base : [-base[0], -base[1]];
  const turn = signedArea(pts) >= 0 ? 1 : -1;
  const e1: Metres = [-turn * e0[1], turn * e0[0]];
  const a = (len[0] + len[2]) / 2;
  const b = (len[1] + len[3]) / 2;
  const [cx, cy] = centroid(pts);
  const c0: Metres = [cx - (e0[0] * a + e1[0] * b) / 2, cy - (e0[1] * a + e1[1] * b) / 2];
  const c1: Metres = [c0[0] + e0[0] * a, c0[1] + e0[1] * a];
  const c2: Metres = [c1[0] + e1[0] * b, c1[1] + e1[1] * b];
  const c3: Metres = [c0[0] + e1[0] * b, c0[1] + e1[1] * b];
  return [c0, c1, c2, c3];
}

function acceptable(candidate: Metres[], original: Metres[], originalArea: number): boolean {
  if (candidate.some((p) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return false;
  if (maxShift(candidate, original) > MAX_VERTEX_SHIFT_M) return false;
  if (edgeLengths(candidate).some((l) => l < MIN_EDGE_M)) return false;
  if (Math.abs(Math.abs(signedArea(candidate)) - originalArea) > MAX_AREA_CHANGE_FRACTION * originalArea) return false;
  if (signedArea(candidate) * signedArea(original) <= 0) return false;
  return !ringSelfIntersects(candidate);
}

export function rationalise(ring: Position[]): Rationalised {
  const unchanged: Rationalised = { ring, kind: 'none', changed: false };
  if (ring.length < 3) return unchanged;
  const { project, unproject } = localProjector(ring[0]);
  const original = ring.map(project);
  const originalArea = Math.abs(signedArea(original));
  if (originalArea === 0 || edgeLengths(original).some((l) => l < MIN_EDGE_M) || ringSelfIntersects(original)) return unchanged;

  let squared = original;
  for (let pass = 0; pass < FIXED_POINT_MAX_PASSES; pass++) {
    const next = squarePass(squared);
    const settled = maxShift(next, squared) <= SNAP_UNCHANGED_M;
    squared = next;
    if (settled) break;
    if (pass === FIXED_POINT_MAX_PASSES - 1) return unchanged;
  }

  const candidates: [SnapKind, Metres[] | null][] = [
    ['rectangle', toRectangle(squared)],
    ['squared', squared],
  ];
  for (const [kind, pts] of candidates) {
    if (!pts || maxShift(pts, original) <= SNAP_UNCHANGED_M) continue;
    if (acceptable(pts, original, originalArea)) return { ring: pts.map(unproject), kind, changed: true };
  }
  return unchanged;
}
