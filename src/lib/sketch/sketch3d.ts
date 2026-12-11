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
  SKETCH3D_COURTYARD_FRACTION,
  SKETCH3D_JOIN_FRACTION,
  SKETCH3D_JOIN_M,
  SKETCH3D_MIN_COURTYARD_M2,
  SKETCH3D_OUTER_FRACTION,
  SKETCH3D_PLANE_PASSES,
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
  holes: Position[][];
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

type Loop = { lifts: { z: number; ring: Metres[] }[] };

const areaOf = (r: Metres[]) => Math.abs(r.reduce((acc, p, i) => acc + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0)) / 2;
const gap = (a: Metres, b: Metres) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const pathLength = (c: Metres[]) => c.reduce((sum, p, i) => (i ? sum + gap(c[i - 1], p) : 0), 0);
const mid = (a: Metres, b: Metres): Metres => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

function inside(p: Metres, ring: Metres[]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

export function chainLoops(edges: [Metres, Metres][]): Metres[][] {
  const chains: Metres[][] = edges.map(([a, b]) => [a, b]);
  const loops: Metres[][] = [];
  const tolerance = (x: Metres[], y: Metres[]) => Math.max(SKETCH3D_JOIN_M, SKETCH3D_JOIN_FRACTION * Math.min(pathLength(x), pathLength(y)));
  for (;;) {
    let best: { d: number; i: number; j: number; ei: 0 | 1; ej: 0 | 1 } | null = null;
    for (let i = 0; i < chains.length; i++) {
      const ci = chains[i];
      if (ci.length >= 4) {
        const d = gap(ci[0], ci[ci.length - 1]);
        if (d <= Math.max(SKETCH3D_JOIN_M, SKETCH3D_JOIN_FRACTION * pathLength(ci) / 2) && (!best || d < best.d)) best = { d, i, j: i, ei: 0, ej: 1 };
      }
      for (let j = i + 1; j < chains.length; j++) {
        const cj = chains[j];
        const tol = tolerance(ci, cj);
        for (const ei of [0, 1] as const)
          for (const ej of [0, 1] as const) {
            const d = gap(ei ? ci[ci.length - 1] : ci[0], ej ? cj[cj.length - 1] : cj[0]);
            if (d <= tol && (!best || d < best.d)) best = { d, i, j, ei, ej };
          }
      }
    }
    if (!best) return loops;
    const { i, j, ei, ej } = best;
    if (i === j) {
      const c = chains.splice(i, 1)[0];
      loops.push([mid(c[0], c[c.length - 1]), ...c.slice(1, -1)]);
      continue;
    }
    const a = ei ? chains[i] : [...chains[i]].reverse();
    const b = ej ? [...chains[j]].reverse() : chains[j];
    const joined = [...a.slice(0, -1), mid(a[a.length - 1], b[0]), ...b.slice(1)];
    chains.splice(j, 1);
    chains[i] = joined;
  }
}

function tidy(raw: Position[]): { ring: Position[]; original: Position[]; kind: ReturnType<typeof rationalise>['kind']; changed: boolean } | null {
  if (raw.length < 3) return null;
  const simplified = simplifyStroke(raw) ?? (polygonAreaM2(raw) >= MIN_OUTLINE_AREA_M2 ? raw : null);
  if (!simplified) return null;
  const snapped = rationalise(simplified);
  const ring = snapRingToOwnTenths(snapped.ring);
  return polygonAreaM2(ring) < MIN_OUTLINE_AREA_M2 ? null : { ring, original: simplified, kind: snapped.kind, changed: snapped.changed };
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
  const planes = heightM === null ? [0] : [0, heightM];

  type Part = { closed: boolean; z: number | null; options: Map<number, [Metres, Metres][]>; lifted: [Metres, Metres][] };
  const parts: Part[] = [];
  for (const s of strokes) {
    const edges = s.segments.flatMap((g) => (g.kind === 'edge' ? [g] : []));
    if (!edges.length) continue;
    const liftEdge = (e: (typeof edges)[number], z: number): [Metres, Metres] => [project(liftTo(e.a, s.camera, z)), project(liftTo(e.b, s.camera, z))];
    if (s.segments.some((g) => g.kind === 'vertical')) {
      parts.push({ closed: false, z: null, options: new Map(), lifted: edges.map((e) => liftEdge(e, planeOf([e.a, e.b], s.camera))) });
      continue;
    }
    const options = new Map(planes.map((z) => [z, edges.map((e) => liftEdge(e, z))]));
    const z = planeOf(edges.flatMap((e) => [e.a, e.b]), s.camera);
    parts.push({ closed: s.closed, z, options, lifted: options.get(z)! });
  }
  for (let pass = 0; pass < SKETCH3D_PLANE_PASSES; pass++) {
    for (const part of parts) {
      if (part.z === null || part.closed || part.options.size < 2) continue;
      const anchors = [...posts, ...parts.flatMap((o) => (o === part ? [] : o.lifted.flat()))];
      const cost = (edges: [Metres, Metres][]) =>
        [edges[0][0], edges[edges.length - 1][1]].reduce((sum, p) => sum + Math.min(...anchors.map((q) => gap(p, q))), 0);
      const [z, lifted] = [...part.options].sort((x, y) => cost(x[1]) - cost(y[1]))[0];
      part.z = z;
      part.lifted = lifted;
    }
  }

  const loops: Loop[] = [];
  const open: [Metres, Metres][] = [];
  const points: Metres[] = [...posts];
  for (const part of parts) {
    for (const [a, b] of part.lifted) points.push(a, b);
    if (part.closed && part.z !== null) {
      const z0 = part.z;
      loops.push({ lifts: [z0, ...planes.filter((z) => z !== z0)].map((z) => ({ z, ring: part.options.get(z)!.map(([a]) => a) })) });
    } else open.push(...part.lifted);
  }
  for (const ring of chainLoops(open)) loops.push({ lifts: [{ z: NaN, ring }] });

  const hullRing = hull(points);
  const usable = loops.filter((l) => areaOf(l.lifts[0].ring) >= SKETCH3D_OUTER_FRACTION * areaOf(hullRing));
  const outerLoop = usable.sort((x, y) => areaOf(y.lifts[0].ring) - areaOf(x.lifts[0].ring))[0];
  const outer = outerLoop ? outerLoop.lifts[0] : { z: NaN, ring: hullRing };
  const outline = tidy(outer.ring.map(unproject));
  if (!outline) return null;

  const outerArea = areaOf(outer.ring);
  const holes: Position[][] = [];
  for (const l of loops) {
    if (l === outerLoop) continue;
    const lifts = [...l.lifts].sort((x, y) => Number(y.z === outer.z) - Number(x.z === outer.z));
    const fit = lifts.find((c) => c.ring.every((p) => inside(p, outer.ring)) && areaOf(c.ring) <= SKETCH3D_COURTYARD_FRACTION * outerArea);
    if (!fit || areaOf(fit.ring) < SKETCH3D_MIN_COURTYARD_M2) continue;
    const hole = tidy(fit.ring.map(unproject));
    if (hole && hole.ring.every((p) => inside(project(p), outline.ring.map(project)))) holes.push(hole.ring);
  }

  return {
    ring: outline.ring,
    heightM,
    holes,
    ...(outline.changed && outline.kind !== 'none' ? { snap: { original: outline.original, kind: outline.kind } } : {}),
  };
}

export function sketchStoreys(heightM: number, floorHeightM: number = DEFAULT_FLOOR_HEIGHT_M) {
  return boxStoreys(heightM, floorHeightM);
}
