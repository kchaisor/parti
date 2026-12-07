import type { Position } from '../geo';
import { boxStoreys, expectedUprightDirection, heightFromUpright, type BoxCamera, type BoxView, type PenStroke, type ScreenPx } from './boxSketch';
import { DEFAULT_FLOOR_HEIGHT_M } from './mass';
import { polygonAreaM2 } from './measure';
import { localProjector, type Metres } from './projection';
import { rationalise, type SnapKind } from './rationalise';
import { simplifyStroke, MIN_OUTLINE_AREA_M2 } from './simplify';
import { snapRingToOwnTenths } from './snapRing';
import {
  BOX_MAX_HEIGHT_M,
  BOX_MIN_HEIGHT_M,
  SKETCH3D_CLOSED_FRACTION,
  SKETCH3D_CLOSED_PX,
  SKETCH3D_MIN_SEGMENT_PX,
  SKETCH3D_SIMPLIFY_PX,
  SKETCH3D_VERTICAL_DEG,
} from './tolerances';

export type SketchSegment = { kind: 'vertical'; base: Position; heightM: number | null } | { kind: 'edge'; a: Position; b: Position };

export interface CapturedStroke {
  camera: BoxCamera;
  segments: SketchSegment[];
  closed: boolean;
}

export interface SketchMass {
  ring: Position[];
  heightM: number | null;
  snap?: { original: Position[]; kind: SnapKind };
}

const DEG = 180 / Math.PI;
const dist = (a: ScreenPx, b: ScreenPx) => Math.hypot(a.x - b.x, a.y - b.y);

function chordDistance(p: ScreenPx, a: ScreenPx, b: ScreenPx): number {
  const len = dist(a, b);
  return len === 0 ? dist(p, a) : Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / len;
}

export function screenCorners(pts: ScreenPx[], tolerancePx: number = SKETCH3D_SIMPLIFY_PX): number[] {
  if (pts.length < 2) return pts.map((_, i) => i);
  const keep = new Set([0, pts.length - 1]);
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [lo, hi] = stack.pop()!;
    let worst = -1;
    let worstD = tolerancePx;
    for (let i = lo + 1; i < hi; i++) {
      const d = chordDistance(pts[i], pts[lo], pts[hi]);
      if (d > worstD) {
        worst = i;
        worstD = d;
      }
    }
    if (worst >= 0) {
      keep.add(worst);
      stack.push([lo, worst], [worst, hi]);
    }
  }
  return [...keep].sort((x, y) => x - y);
}

function angleDeg(u: ScreenPx, v: ScreenPx): number {
  return Math.abs(Math.atan2(u.x * v.y - u.y * v.x, u.x * v.x + u.y * v.y)) * DEG;
}

function uprightFrom(base: PenStroke[number], top: PenStroke[number], view: BoxView): boolean {
  if (!base.ground) return false;
  const expected = expectedUprightDirection(base.ground, view);
  return !!expected && angleDeg(expected, { x: top.screen.x - base.screen.x, y: top.screen.y - base.screen.y }) <= SKETCH3D_VERTICAL_DEG;
}

export function captureStroke(stroke: PenStroke, view: BoxView): CapturedStroke | null {
  if (stroke.length < 2) return null;
  const screen = stroke.map((s) => s.screen);
  const corners = screenCorners(screen);
  const segments: SketchSegment[] = [];
  for (let k = 1; k < corners.length; k++) {
    const a = stroke[corners[k - 1]];
    const b = stroke[corners[k]];
    if (dist(a.screen, b.screen) < SKETCH3D_MIN_SEGMENT_PX) continue;
    const [base, top] = uprightFrom(a, b, view) ? [a, b] : uprightFrom(b, a, view) ? [b, a] : [null, null];
    if (base?.ground && top) {
      const h = top.ground ? heightFromUpright(base.ground, top.ground, view.camera) : null;
      segments.push({ kind: 'vertical', base: base.ground, heightM: h !== null && h >= BOX_MIN_HEIGHT_M && h <= BOX_MAX_HEIGHT_M ? h : null });
    } else if (a.ground && b.ground) {
      segments.push({ kind: 'edge', a: a.ground, b: b.ground });
    }
  }
  if (!segments.length) return null;
  let length = 0;
  for (let i = 1; i < screen.length; i++) length += dist(screen[i - 1], screen[i]);
  const gap = dist(screen[0], screen[screen.length - 1]);
  const closed = gap <= Math.max(SKETCH3D_CLOSED_PX, SKETCH3D_CLOSED_FRACTION * length) && segments.filter((s) => s.kind === 'edge').length >= 2;
  return { camera: view.camera, segments, closed };
}

export function liftTo(ground: Position, camera: BoxCamera, heightM: number): Position {
  const { project, unproject } = localProjector(camera.ground);
  const [x, y] = project(ground);
  const k = (camera.altitudeM - heightM) / camera.altitudeM;
  return unproject([x * k, y * k]);
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function hull(points: Metres[]): Metres[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: Metres, a: Metres, b: Metres) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (pts: Metres[]) => {
    const out: Metres[] = [];
    for (const q of pts) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return [...half(p), ...half([...p].reverse())];
}

export function interpretSketch(strokes: CapturedStroke[]): SketchMass | null {
  const verticals = strokes.flatMap((s) => s.segments.flatMap((g) => (g.kind === 'vertical' ? [g] : [])));
  const heights = verticals.flatMap((v) => (v.heightM === null ? [] : [v.heightM]));
  const heightM = heights.length ? median(heights) : null;
  const origin = strokes[0]?.camera.ground;
  if (!origin) return null;
  const { project, unproject } = localProjector(origin);
  const posts = verticals.map((v) => project(v.base));
  const nearestPost = (p: Position) => posts.reduce((m, q) => Math.min(m, Math.hypot(q[0] - project(p)[0], q[1] - project(p)[1])), Infinity);
  const planeOf = (ends: Position[], camera: BoxCamera): number => {
    if (heightM === null || !posts.length) return 0;
    const cost = (z: number) => Math.min(...ends.map((g) => nearestPost(liftTo(g, camera, z))));
    return cost(heightM) < cost(0) ? heightM : 0;
  };

  const loops: Metres[][] = [];
  const points: Metres[] = [...posts];
  for (const s of strokes) {
    const edges = s.segments.flatMap((g) => (g.kind === 'edge' ? [g] : []));
    if (!edges.length) continue;
    const strokeZ = s.segments.some((g) => g.kind === 'vertical') ? null : planeOf(edges.flatMap((e) => [e.a, e.b]), s.camera);
    const lifted = edges.map((e) => {
      const z = strokeZ ?? planeOf([e.a, e.b], s.camera);
      return [project(liftTo(e.a, s.camera, z)), project(liftTo(e.b, s.camera, z))] as const;
    });
    for (const [a, b] of lifted) points.push(a, b);
    if (s.closed && strokeZ !== null) loops.push(lifted.map(([a]) => a));
  }

  const area = (r: Metres[]) => Math.abs(r.reduce((acc, p, i) => acc + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0)) / 2;
  const loop = loops.sort((x, y) => area(y) - area(x))[0];
  const raw = (loop && area(loop) > 0 ? loop : hull(points)).map(unproject);
  if (raw.length < 3) return null;
  const simplified = simplifyStroke(raw) ?? (polygonAreaM2(raw) >= MIN_OUTLINE_AREA_M2 ? raw : null);
  if (!simplified) return null;
  const snapped = rationalise(simplified);
  const ring = snapRingToOwnTenths(snapped.ring);
  if (polygonAreaM2(ring) < MIN_OUTLINE_AREA_M2) return null;
  return { ring, heightM, ...(snapped.changed && snapped.kind !== 'none' ? { snap: { original: simplified, kind: snapped.kind } } : {}) };
}

export function sketchStoreys(heightM: number, floorHeightM: number = DEFAULT_FLOOR_HEIGHT_M) {
  return boxStoreys(heightM, floorHeightM);
}
