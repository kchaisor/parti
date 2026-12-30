import type { PolygonGeometry, Position } from '../geo';
import { localProjector, type Metres } from './projection';
import type { SunPosition } from './sun';

/** A block of the building. Its heights are on the same scale as the ground it stands on, where flat ground is 0. */
export interface ShadowPart {
  rings: Position[][];
  heightM: number;
  /** Sloped pieces of roof over it, each flat, convex and solid down to the ground. */
  slopes?: { at: Position; heightM: number }[][];
}

/** The height of the ground at a point. */
export type GroundAt = (p: Position) => number;

/** Lower than this a shadow runs off across the suburb and says nothing useful. */
export const MIN_SUN_ALTITUDE_DEG = 5;

/*
 * Everything is worked out in strips that run the way the shadow falls. `v` is the distance across the strips and `u`
 * the distance along them, so a shadow is just each wall-to-wall span stretched further along `u`. Strips end wherever
 * two edges meet or cross, which makes the spans inside one strip exact and free of overlaps. On sloping ground each corner
 * is stretched until it meets the ground, so a shadow is longer downhill and shorter uphill.
 */
type P = [v: number, u: number];
type Edge = [P, P];
interface Span {
  lo: Edge;
  hi: Edge;
}
interface Region {
  edges: Edge[];
  breaks: number[];
  spansAt(v: number): Span[];
}
interface Axes {
  into(p: Position): P;
  back(p: P): Position;
}

const EPS = 1e-6;
/** Blocks that share a wall can leave a hairline between their spans. */
const JOIN_M = 0.01;

const uAt = ([a, b]: Edge, v: number) => a[1] + ((v - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);

function axes(origin: Position, azimuthDeg: number): Axes {
  const { project, unproject } = localProjector(origin);
  const away = ((azimuthDeg + 180) * Math.PI) / 180;
  const d: Metres = [Math.sin(away), Math.cos(away)];
  return {
    into: (p) => {
      const [x, y] = project(p);
      return [x * d[1] - y * d[0], x * d[0] + y * d[1]];
    },
    back: ([v, u]) => unproject([v * d[1] + u * d[0], u * d[1] - v * d[0]]),
  };
}

const edgesOf = (ring: P[]): Edge[] => ring.map((p, i): Edge => [p, ring[(i + 1) % ring.length]]).filter(([a, b]) => Math.abs(a[0] - b[0]) > EPS);

function crossing(a: Edge, b: Edge): number | null {
  const lo = Math.max(Math.min(a[0][0], a[1][0]), Math.min(b[0][0], b[1][0]));
  const hi = Math.min(Math.max(a[0][0], a[1][0]), Math.max(b[0][0], b[1][0]));
  if (hi - lo <= EPS) return null;
  const from = uAt(a, lo) - uAt(b, lo);
  const to = uAt(a, hi) - uAt(b, hi);
  return from * to < 0 ? lo + ((hi - lo) * from) / (from - to) : null;
}

const crossings = (as: Edge[], bs: Edge[]) => as.flatMap((a) => bs.flatMap((b) => crossing(a, b) ?? []));

function breaksOf(edges: Edge[]): number[] {
  return [...edges.flatMap(([a, b]) => [a[0], b[0]]), ...edges.flatMap((a, i) => crossings([a], edges.slice(i + 1)))];
}

function spansOf(edges: Edge[], v: number): Span[] {
  const hit = edges.filter(([a, b]) => a[0] < v !== b[0] < v).sort((a, b) => uAt(a, v) - uAt(b, v));
  return Array.from({ length: hit.length >> 1 }, (_, i) => ({ lo: hit[2 * i], hi: hit[2 * i + 1] }));
}

function mergeSpans(spans: Span[], v: number): Span[] {
  const out: Span[] = [];
  for (const s of spans.sort((a, b) => uAt(a.lo, v) - uAt(b.lo, v))) {
    const last = out[out.length - 1];
    if (!last || uAt(s.lo, v) > uAt(last.hi, v) + JOIN_M) out.push({ ...s });
    else if (uAt(s.hi, v) > uAt(last.hi, v)) last.hi = s.hi;
  }
  return out;
}

/** How far apart the ground is looked at along a shadow. It is known on a 4 m grid. */
const LOOK_M = 2;
/** Loaded ground runs on level past its edge, so a shadow always lands. This only stops a runaway. */
const FURTHEST_M = 3000;
/** An edge of the shadow is followed this closely over uneven ground, with points no nearer than the least and no further than the most. */
const FOLLOW_M = 0.25;
const LEAST_EDGE_M = 1;
const MOST_EDGE_M = 8;

/** How far the shadow of a point `topM` high runs before it meets the ground. Past there the hillside is in its own shade, not the building's. */
function runOf([v, u]: P, topM: number, ax: Axes, lengthPerM: number, groundAt?: GroundAt): number {
  if (!groundAt) return topM * lengthPerM;
  const fall = LOOK_M / lengthPerM;
  let above = topM - groundAt(ax.back([v, u]));
  if (above <= 0) return 0;
  for (let n = 1; n * LOOK_M <= FURTHEST_M; n++) {
    const next = topM - n * fall - groundAt(ax.back([v, u + n * LOOK_M]));
    if (next <= 0) return (n - 1 + above / (above - next)) * LOOK_M;
    above = next;
  }
  return FURTHEST_M;
}

interface Corner {
  p: P;
  topM: number;
  runM: number;
}

/** A piece's corners, with more between them where the shadow of a straight edge bends over the ground. */
function cornersOf(piece: { at: Position; heightM: number }[], ax: Axes, lengthPerM: number, groundAt?: GroundAt): Corner[] {
  const corner = (p: P, topM: number): Corner => ({ p, topM, runM: runOf(p, topM, ax, lengthPerM, groundAt) });
  const given = piece.map(({ at, heightM }) => corner(ax.into(at), heightM));
  if (!groundAt) return given;
  const between = (a: Corner, b: Corner): Corner[] => {
    const long = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]);
    if (long < 2 * LEAST_EDGE_M || Math.abs(a.p[0] - b.p[0]) <= EPS) return [];
    const mid = corner([(a.p[0] + b.p[0]) / 2, (a.p[1] + b.p[1]) / 2], (a.topM + b.topM) / 2);
    if (long <= MOST_EDGE_M && Math.abs(mid.runM - (a.runM + b.runM) / 2) < FOLLOW_M) return [];
    return [...between(a, mid), mid, ...between(mid, b)];
  };
  return given.flatMap((a, i) => [a, ...between(a, given[(i + 1) % given.length])]);
}

function sweptRegion(parts: ShadowPart[], ax: Axes, lengthPerM: number, groundAt?: GroundAt): Region {
  const pieces = parts.flatMap(({ rings, heightM, slopes = [] }) => [...rings.map((ring) => ({ level: true, piece: ring.map((at) => ({ at, heightM })) })), ...slopes.map((piece) => ({ level: false, piece }))]);
  const swept = pieces.map(({ level, piece }) => {
    const corners = cornersOf(piece, ax, lengthPerM, groundAt);
    const points = corners.map((c) => c.p);
    const thrown = corners.map(({ p: [v, u], runM }): P => [v, u + runM]);
    const far = new Map(points.map((p, i): [Edge, Edge] => [[p, points[(i + 1) % points.length]], [thrown[i], thrown[(i + 1) % points.length]]]).filter(([[a, b]]) => Math.abs(a[0] - b[0]) > EPS));
    return { walls: [...far.keys()], far, level };
  });
  // A sloped piece stands inside the walls already listed, and shares most of its edges with the next one.
  const key = (e: Edge) => e.map((p) => p.map((n) => n.toFixed(5)).join()).sort().join(' ');
  const thrown = new Map(swept.filter((s) => !s.level).flatMap(({ far }) => [...far.values()].map((e): [string, Edge] => [key(e), e])));
  const edges = [...swept.filter((s) => s.level).flatMap(({ walls, far }) => [...walls, ...far.values()]), ...thrown.values()];
  const spansAt = (v: number) => 
    // A roof that falls away from the sun can throw its near edge further than its far one.
    mergeSpans(swept.flatMap(({ walls, far, level }) => spansOf(walls, v).flatMap(({ lo, hi }) => (level ? [hi] : [hi, lo]).map((e) => ({ lo, hi: far.get(e)! })))), v);
  return { edges, breaks: breaksOf(edges), spansAt };
}

const polygonsOf = (g: PolygonGeometry) => (g.type === 'Polygon' ? [g.coordinates as number[][][]] : (g.coordinates as number[][][][]));

function lotRegion(lot: PolygonGeometry, ax: Axes): Region {
  const edges = polygonsOf(lot).flatMap((poly) => poly.flatMap((ring) => edgesOf(ring.map((c) => ax.into([c[0], c[1]])))));
  return { edges, breaks: breaksOf(edges), spansAt: (v) => spansOf(edges, v) };
}

/** Runs `visit` over each strip, between neighbouring breaks. */
function strips(breaks: number[], visit: (from: number, to: number) => void): void {
  const at = [...breaks].sort((a, b) => a - b);
  for (let i = 1; i < at.length; i++) if (at[i] - at[i - 1] > EPS) visit(at[i - 1], at[i]);
}

function overlapM2(a: Region, b: Region): number {
  let area = 0;
  strips([...a.breaks, ...b.breaks, ...crossings(a.edges, b.edges)], (from, to) => {
    const v = (from + to) / 2;
    const others = b.spansAt(v);
    if (!others.length) return;
    for (const s of a.spansAt(v))
      for (const o of others) area += (to - from) * Math.max(0, Math.min(uAt(s.hi, v), uAt(o.hi, v)) - Math.max(uAt(s.lo, v), uAt(o.lo, v)));
  });
  return area;
}

export interface Shadow {
  /** Pieces that touch but never overlap, so a see-through fill stays even. */
  pieces: Position[][];
  /** How much of a lot is in shadow. */
  onLotM2(lot: PolygonGeometry): number;
}

/** The building's shadow as seen from above, or null when the sun is down or too low. Without `groundAt` the ground is flat, at 0. */
export function castShadow(parts: ShadowPart[], sun: SunPosition, groundAt?: GroundAt): Shadow | null {
  const origin = parts[0]?.rings[0]?.[0];
  if (!origin || sun.altitudeDeg < MIN_SUN_ALTITUDE_DEG) return null;
  const ax = axes(origin, sun.azimuthDeg);
  const region = sweptRegion(parts, ax, 1 / Math.tan((sun.altitudeDeg * Math.PI) / 180), groundAt);
  const open: (Span & { from: number; to: number })[] = [];
  strips(region.breaks, (from, to) => {
    for (const s of region.spansAt((from + to) / 2)) {
      const same = open.find((o) => o.lo === s.lo && o.hi === s.hi && from - o.to <= EPS);
      if (same) same.to = to;
      else open.push({ ...s, from, to });
    }
  });
  // Neighbouring pieces get a point wherever the other has a corner. Without it, pinholes show along the join.
  const key = (v: number) => Math.round(v * 1e4);
  const corners = new Map<number, number[]>();
  for (const { lo, hi, from, to } of open) for (const v of [from, to]) corners.set(key(v), [...(corners.get(key(v)) ?? []), uAt(lo, v), uAt(hi, v)]);
  const side = ({ lo, hi }: Span, v: number): P[] => {
    const [a, b] = [uAt(lo, v), uAt(hi, v)];
    const between = corners.get(key(v))!.filter((u) => u > a + EPS && u < b - EPS).sort((x, y) => x - y);
    return [a, ...between, b].map((u): P => [v, u]);
  };
  return {
    pieces: open.map((s) => [...side(s, s.to), ...side(s, s.from).reverse()].map(ax.back)),
    onLotM2: (lot) => overlapM2(region, lotRegion(lot, ax)),
  };
}

export function lotAreaM2(lot: PolygonGeometry): number {
  return sharedM2(lot, lot);
}

export function sharedM2(a: PolygonGeometry, b: PolygonGeometry): number {
  const c = polygonsOf(a)[0][0][0];
  const ax = axes([c[0], c[1]], 0);
  return overlapM2(lotRegion(a, ax), lotRegion(b, ax));
}

/** What is left of `a` outside `b`, in pieces that touch but never overlap. */
export function outsideOf(a: PolygonGeometry, b: PolygonGeometry): Position[][] {
  const c = polygonsOf(a)[0][0][0];
  const ax = axes([c[0], c[1]], 0);
  const [whole, away] = [lotRegion(a, ax), lotRegion(b, ax)];
  const open: (Span & { from: number; to: number })[] = [];
  strips([...whole.breaks, ...away.breaks, ...crossings(whole.edges, away.edges)], (from, to) => {
    const v = (from + to) / 2;
    const holes = away.spansAt(v);
    for (const s of whole.spansAt(v)) {
      let lo = s.lo;
      const left: Span[] = [];
      for (const h of holes) {
        if (uAt(h.hi, v) <= uAt(lo, v) || uAt(h.lo, v) >= uAt(s.hi, v)) continue;
        if (uAt(h.lo, v) > uAt(lo, v)) left.push({ lo, hi: h.lo });
        lo = h.hi;
      }
      if (uAt(lo, v) < uAt(s.hi, v)) left.push({ lo, hi: s.hi });
      for (const piece of left) {
        const same = open.find((o) => o.lo === piece.lo && o.hi === piece.hi && from - o.to <= EPS);
        if (same) same.to = to;
        else open.push({ ...piece, from, to });
      }
    }
  });
  return open.map(({ lo, hi, from, to }) => [[to, uAt(lo, to)], [to, uAt(hi, to)], [from, uAt(hi, from)], [from, uAt(lo, from)]].map((p) => ax.back(p as P)));
}
