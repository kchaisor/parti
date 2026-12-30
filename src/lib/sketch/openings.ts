/**
 * Courtyards and notches: straight-sided openings cut through every floor of a building. The outline keeps its shape, and
 * whatever an opening takes away is worked out from it each time, so pulling a wall or moving a cut never loses one.
 */
import type { Position } from '../geo';
import { insideRing, signedAreaM } from './clip';
import { pointSegmentDistance, polygonAreaM2 } from './measure';
import { localProjector, type Metres } from './projection';

export interface Opening {
  /** Four corners of a rectangle. */
  ring: Position[];
  /** Sides that run out through the wall, by the corner each starts at. None makes a courtyard, any makes a notch. */
  open?: number[];
}

/** Guess. Any narrower is a light shaft, not an outdoor space. */
export const MIN_OPENING_M = 3;
export const MAX_OPENING_M = 100;
export const validOpeningSize = (m: number) => Number.isFinite(m) && m >= MIN_OPENING_M && m <= MAX_OPENING_M;
export const MAX_OPENINGS = 12;
/** An opening drawn this close to an outside wall goes through it: what is left between would be too thin to use. */
const THROUGH_M = 2;
/** Sides this close to a wall or a cut line up with it, so no sliver is left. */
const LINE_UP_M = 0.6;
/** How far a notch runs past the wall, so the wall is cut cleanly. */
const PAST_M = 0.5;
const MIN_PIECE_M2 = 1;
const EPS = 1e-4;

type Edge = [Metres, Metres];
type Pair = readonly [number, number];
const minus = (a: Metres, b: Metres): Metres => [a[0] - b[0], a[1] - b[1]];
const cross = (a: Metres, b: Metres) => a[0] * b[1] - a[1] * b[0];
const dot = (a: Metres, b: Metres) => a[0] * b[0] + a[1] * b[1];
const size = (a: Metres) => Math.hypot(a[0], a[1]);
const lerp = (a: Metres, b: Metres, t: number): Metres => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const plus = (a: Metres, d: Metres, k: number): Metres => [a[0] + d[0] * k, a[1] + d[1] * k];
const edgesOf = (ring: Metres[]) => ring.map((p, i): Edge => [p, ring[(i + 1) % ring.length]]);
const ccw = (ring: Metres[]) => (signedAreaM(ring) < 0 ? [...ring].reverse() : ring);

/*
 * A floor with a courtyard is still one ring, so everything that works on outlines works on it too: the ring runs in to the
 * courtyard and back out along the same line. That line is a seam, not a wall. Its two edges match exactly, end to end.
 */
const same = (a: Pair, b: Pair) => a[0] === b[0] && a[1] === b[1];

/** The edges of a ring that are walls, leaving out seams. */
export function wallsIn<P extends Pair>(ring: readonly P[]): [P, P][] {
  const edges = ring.map((p, i): [P, P] => [p, ring[(i + 1) % ring.length]]);
  return edges.filter(([a, b], i) => !edges.some(([c, d], j) => i !== j && same(a, d) && same(b, c)));
}

/** A ring with its seams taken out: the outline, then any courtyards. */
export function loopsIn<P extends Pair>(ring: P[]): P[][] {
  const left = wallsIn(ring);
  if (left.length === ring.length) return [ring];
  const loops: P[][] = [];
  while (left.length) {
    const [first] = left.splice(0, 1);
    const loop = [first[0]];
    for (let at = first[1]; !same(at, first[0]); ) {
      const next = left.findIndex(([a]) => same(a, at));
      if (next < 0) break;
      loop.push(at);
      [[, at]] = left.splice(next, 1);
    }
    loops.push(loop);
  }
  const area = (loop: P[]) => Math.abs(signedAreaM(loop as unknown as Metres[]));
  return loops.sort((a, b) => area(b) - area(a));
}

/** The first place a line from `from` leaves a ring, in metres along `way`. null when it starts outside. */
function exitM(ring: Metres[], from: Metres, way: Metres): number | null {
  if (!insideRing(from, ring)) return null;
  const hits = edgesOf(ring).flatMap(([a, b]) => {
    const d = minus(b, a);
    const den = cross(way, d);
    if (Math.abs(den) < 1e-9) return [];
    const [t, s] = [cross(minus(a, from), d) / den, cross(minus(a, from), way) / den];
    return t > EPS && s >= -1e-9 && s <= 1 + 1e-9 ? [t] : [];
  });
  return hits.length ? Math.min(...hits) : null;
}

const outOf = ([a, b]: Edge): Metres => {
  const d = minus(b, a);
  const n = size(d) || 1;
  return [d[1] / n, -d[0] / n];
};
/** Places along a side to look out from. */
const ALONG = [0.02, 0.25, 0.5, 0.75, 0.98];

/** The opening with its open sides carried out past the wall. Counter-clockwise. */
function carried(outline: Metres[], corners: Metres[], open: readonly number[]): Metres[] {
  const out = corners.map((p): Metres => [...p]);
  for (const i of open) {
    const j = (i + 1) % 4;
    const way = outOf([corners[i], corners[j]]);
    const [backI, backJ] = [corners[(i + 3) % 4], corners[(i + 2) % 4]];
    const depth = size(minus(corners[i], backI));
    // From just inside the far side, so a wall pulled in or out is always met.
    const exits = ALONG.flatMap((t) => exitM(outline, plus(lerp(backI, backJ, t), way, 0.01), way) ?? []);
    if (!exits.length) continue;
    const by = Math.max(...exits) + 0.01 + PAST_M - depth;
    out[i] = plus(out[i], way, by);
    out[j] = plus(out[j], way, by);
  }
  return out;
}

/** What each opening takes from an outline, in map points. */
export function cutoutsOf(outline: Position[], openings: readonly Opening[] | undefined): Position[][] {
  if (!openings?.length) return [];
  const { project, unproject } = localProjector(outline[0]);
  const ring = ccw(outline.map(project));
  return openings.map((o) => carried(ring, o.ring.map(project), o.open ?? []).map(unproject));
}

/** Takes a convex shape out of some loops, which run with the floor on their left. */
function without(edges: Edge[], cutout: Metres[]): Edge[] {
  const cutter = edgesOf(cutout);
  const points: Metres[] = [];
  /** One copy of each corner, so pieces join up exactly. */
  const point = (p: Metres) => points.find((q) => size(minus(p, q)) < EPS) ?? (points.push(p), p);
  const pieces = (list: Edge[], others: Edge[]) =>
    list.flatMap(([a, b]): Edge[] => {
      const d = minus(b, a);
      const len = size(d);
      if (len < EPS) return [];
      const stops = others.flatMap(([p, q]) => {
        const e = minus(q, p);
        const den = cross(d, e);
        const ends = [p, q].filter((r) => pointSegmentDistance(r, [a, b]) < EPS).map((r) => dot(minus(r, a), d) / (len * len));
        if (Math.abs(den) < 1e-9 * len * size(e)) return ends;
        const [t, s] = [cross(minus(p, a), e) / den, cross(minus(p, a), d) / den];
        const [slackT, slackS] = [EPS / len, EPS / (size(e) || 1)];
        return t > -slackT && t < 1 + slackT && s > -slackS && s < 1 + slackS ? [...ends, t] : ends;
      });
      const marks = [0, ...stops.filter((t) => t * len > EPS && (1 - t) * len > EPS).sort((x, y) => x - y), 1];
      const at = marks.filter((t, i) => i === 0 || (t - marks[i - 1]) * len > EPS || i === marks.length - 1).map((t) => point(t === 0 ? a : t === 1 ? b : lerp(a, b, t)));
      return at.slice(1).flatMap((p, i): Edge[] => (p === at[i] ? [] : [[at[i], p]]));
    });
  const on = (m: Metres, list: Edge[]) => list.find((e) => pointSegmentDistance(m, e) < EPS);
  const insideAll = (m: Metres) => edges.reduce((inside, [[xi, yi], [xj, yj]]) => (yi > m[1] !== yj > m[1] && m[0] < ((xj - xi) * (m[1] - yi)) / (yj - yi) + xi ? !inside : inside), false);
  const kept = pieces(edges, cutter).filter(([a, b]) => {
    const m = lerp(a, b, 0.5);
    const shared = on(m, cutter);
    return shared ? dot(minus(b, a), minus(shared[1], shared[0])) < 0 : !insideRing(m, cutout);
  });
  const added = pieces(cutter, edges).flatMap(([a, b]): Edge[] => {
    const m = lerp(a, b, 0.5);
    return !on(m, edges) && insideAll(m) ? [[b, a]] : [];
  });
  return [...kept, ...added];
}

function traced(edges: Edge[]): Metres[][] {
  const left = [...edges];
  const loops: Metres[][] = [];
  while (left.length) {
    const [first] = left.splice(0, 1);
    const loop = [first[0]];
    let [from, at] = first;
    while (at !== first[0]) {
      const back = Math.atan2(from[1] - at[1], from[0] - at[0]);
      // Where two loops touch, the sharpest way round keeps the floor on the left.
      let best = -1;
      let least = Infinity;
      left.forEach(([a, b], i) => {
        if (a !== at) return;
        const turn = (((back - Math.atan2(b[1] - a[1], b[0] - a[0])) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        if (turn < least) [best, least] = [i, turn];
      });
      if (best < 0) break;
      loop.push(at);
      [[from, at]] = left.splice(best, 1);
    }
    if (at === first[0]) loops.push(loop);
  }
  return loops.map((loop) => loop.filter((p, i) => pointSegmentDistance(p, [loop[(i + loop.length - 1) % loop.length], loop[(i + 1) % loop.length]]) > EPS)).filter((loop) => loop.length >= 3 && Math.abs(signedAreaM(loop)) >= MIN_PIECE_M2);
}

/** Joins a courtyard to the outline round it by a seam, run square from the middle of one of its walls. */
function seamed(outer: Metres[], hole: Metres[], blocking: Metres[][]): Metres[] | null {
  let best: { m: number; ring: Metres[] } | null = null;
  hole.forEach((a, h) => {
    const b = hole[(h + 1) % hole.length];
    const d = minus(b, a);
    // The hole runs clockwise, so the floor is to its left.
    const way: Metres = [-d[1] / size(d), d[0] / size(d)];
    for (const t of [0.5, 0.35, 0.65]) {
      const from = lerp(a, b, t);
      const reach = (ring: Metres[]) =>
        edgesOf(ring).flatMap(([p, q], k) => {
          const e = minus(q, p);
          const den = cross(way, e);
          if (Math.abs(den) < 1e-9) return [];
          const [m, s] = [cross(minus(p, from), e) / den, cross(minus(p, from), way) / den];
          return m > EPS && s >= 0 && s <= 1 ? [{ m, k, clear: Math.min(s, 1 - s) * size(e) > EPS * 10 }] : [];
        }).reduce<{ m: number; k: number; clear: boolean } | null>((x, y) => (x && x.m <= y.m ? x : y), null);
      const hit = reach(outer);
      if (!hit?.clear || (best && best.m <= hit.m + 0.01) || blocking.some((o) => (reach(o)?.m ?? Infinity) < hit.m)) continue;
      const to = plus(from, way, hit.m);
      const round = Array.from({ length: hole.length }, (_, i) => hole[(h + 1 + i) % hole.length]);
      best = { m: hit.m, ring: [...outer.slice(0, hit.k + 1), to, from, ...round, from, to, ...outer.slice(hit.k + 1)] };
    }
  });
  return (best as { ring: Metres[] } | null)?.ring ?? null;
}

/** An outline with cutouts taken out of it: usually one ring, more when they cut it in two, none when nothing is left. */
export function pierced(ring: Position[], cutouts: Position[][]): Position[][] {
  if (!cutouts.length) return [ring];
  const { project, unproject } = localProjector(ring[0]);
  const drawn = ccw(ring.map(project));
  const loops = traced(cutouts.reduce<Edge[]>((edges, c) => without(edges, ccw(c.map(project))), edgesOf(drawn)));
  const outers = loops.filter((l) => signedAreaM(l) > 0);
  const holes = loops.filter((l) => signedAreaM(l) < 0);
  return outers.map((outer) => {
    let joined = outer;
    let mine = holes.filter((h) => insideRing(lerp(h[0], h[1], 0.5), outer));
    while (mine.length) {
      const next = mine.reduce<{ hole: Metres[]; ring: Metres[] } | null>((found, hole) => {
        const made = found ? null : seamed(joined, hole, mine.filter((o) => o !== hole));
        return found ?? (made && { hole, ring: made });
      }, null);
      if (!next) break;
      joined = next.ring;
      mine = mine.filter((h) => h !== next.hole);
    }
    return joined.map(unproject);
  });
}

/** The floor left once the openings are cut. */
export const builtAreaM2 = (outline: Position[], openings: readonly Opening[] | undefined) =>
  openings?.length ? pierced(outline, cutoutsOf(outline, openings)).reduce((sum, r) => sum + polygonAreaM2(r), 0) : polygonAreaM2(outline);

/** Turned so the longest wall runs along x. Openings are always square to it. */
export interface Frame {
  into: (p: Position) => Metres;
  back: (p: Metres) => Position;
  ring: Metres[];
}
export function openingFrame(outline: Position[]): Frame {
  const { project, unproject } = localProjector(outline[0]);
  const drawn = ccw(outline.map(project));
  // The first of the longest, so rounding never swaps two walls of one length.
  const [a, b] = edgesOf(drawn).reduce((best, e) => (size(minus(e[1], e[0])) > size(minus(best[1], best[0])) + 0.01 ? e : best));
  const n = size(minus(b, a));
  const u: Metres = [(b[0] - a[0]) / n, (b[1] - a[1]) / n];
  const into = (p: Position): Metres => {
    const m = project(p);
    return [dot(m, u), cross(u, m)];
  };
  return { into, back: ([x, y]) => unproject([x * u[0] - y * u[1], x * u[1] + y * u[0]]), ring: ccw(outline.map(into)) };
}

export interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}
const cornersOf = ({ x0, x1, y0, y1 }: Box): Metres[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** An opening on this part of the building, or null when it would miss it, be too small or leave nothing. `lines` are cuts it can line up with. */
export function openingAt(outline: Position[], box: Box, lines: [Position, Position][] = [], snap = true): Opening | null {
  const { into, back, ring } = openingFrame(outline);
  const walls = [...edgesOf(ring), ...lines.map(([p, q]): Edge => [into(p), into(q)])];
  const lineUp = (v: number, k: 0 | 1, from: number, to: number) => {
    if (!snap) return v;
    const near = walls.filter(([p, q]) => Math.abs(p[k] - q[k]) < 0.05 && Math.max(p[1 - k], q[1 - k]) > from - 0.05 && Math.min(p[1 - k], q[1 - k]) < to + 0.05).map(([p]) => p[k]);
    const best = near.reduce((a, w) => (Math.abs(w - v) < Math.abs(a - v) ? w : a), Infinity);
    return Math.abs(best - v) <= LINE_UP_M ? best : v;
  };
  const { x0, x1, y0, y1 } = box;
  const lined: Box = { x0: lineUp(x0, 0, y0, y1), x1: lineUp(x1, 0, y0, y1), y0: lineUp(y0, 1, x0, x1), y1: lineUp(y1, 1, x0, x1) };
  if (!validOpeningSize(lined.x1 - lined.x0 + EPS) || !validOpeningSize(lined.y1 - lined.y0 + EPS)) return null;
  const corners = cornersOf(lined);
  const open = [0, 1, 2, 3].filter((i) => {
    const [a, b] = [corners[i], corners[(i + 1) % 4]];
    const way = outOf([a, b]);
    return ALONG.every((t) => (exitM(ring, plus(lerp(a, b, t), way, -0.01), way) ?? 0) <= THROUGH_M);
  });
  const opening: Opening = { ring: corners.map(back), ...(open.length ? { open } : {}) };
  const whole = polygonAreaM2(outline);
  const left = builtAreaM2(outline, [opening]);
  return left < whole - 1 && left > MIN_PIECE_M2 ? opening : null;
}

/** The opening's own size along and across the building, inside the walls. */
export function openingSize(outline: Position[], opening: Opening): { alongM: number; acrossM: number; box: Box } {
  const { into, ring } = openingFrame(outline);
  const corners = opening.ring.map(into);
  const open = opening.open ?? [];
  const box: Box = { x0: Math.min(...corners.map((p) => p[0])), x1: Math.max(...corners.map((p) => p[0])), y0: Math.min(...corners.map((p) => p[1])), y1: Math.max(...corners.map((p) => p[1])) };
  // An open side ends at the wall, wherever that has been pulled to.
  for (const i of open) {
    const [a, b, c, d] = [0, 1, 2, 3].map((k) => corners[(i + k) % 4]);
    const way = outOf([a, b]);
    const exits = ALONG.flatMap((t) => exitM(ring, plus(lerp(d, c, t), way, 0.01), way) ?? []);
    if (!exits.length) continue;
    const at = plus(d, way, Math.max(...exits) + 0.01);
    if (Math.abs(way[0]) > 0.7) box[way[0] > 0 ? 'x1' : 'x0'] = at[0];
    else box[way[1] > 0 ? 'y1' : 'y0'] = at[1];
  }
  return { alongM: box.x1 - box.x0, acrossM: box.y1 - box.y0, box };
}

export const isNotch = (o: Opening) => !!o.open?.length;

const shiftedBox = ({ x0, x1, y0, y1 }: Box, dx: number, dy: number): Box => ({ x0: x0 + dx, x1: x1 + dx, y0: y0 + dy, y1: y1 + dy });

/** The opening dragged from one point to another. */
export function movedOpening(outline: Position[], opening: Opening, from: Position, to: Position, lines: [Position, Position][] = []): Opening | null {
  const { into } = openingFrame(outline);
  const [a, b] = [into(from), into(to)];
  return openingAt(outline, shiftedBox(openingSize(outline, opening).box, b[0] - a[0], b[1] - a[1]), lines);
}

/** The opening at another size. It stays against its wall, or centred where it has none. */
export function resizedOpening(outline: Position[], opening: Opening, alongM: number, acrossM: number): Opening | null {
  const { into } = openingFrame(outline);
  const { box } = openingSize(outline, opening);
  const corners = opening.ring.map(into);
  const ways = (opening.open ?? []).map((i) => outOf([corners[i], corners[(i + 1) % 4]]));
  const span = (lo: number, hi: number, m: number, k: 0 | 1): [number, number] => {
    const [low, high] = [ways.some((w) => w[k] < -0.7), ways.some((w) => w[k] > 0.7)];
    if (low !== high) return low ? [lo, lo + m] : [hi - m, hi];
    return [(lo + hi - m) / 2, (lo + hi + m) / 2];
  };
  const [x0, x1] = span(box.x0, box.x1, alongM, 0);
  const [y0, y1] = span(box.y0, box.y1, acrossM, 1);
  return openingAt(outline, { x0, x1, y0, y1 }, [], false);
}

/** The size a tap makes. */
export const USUAL_OPENING_M = 9;
/** From one corner to the opposite one, as dragged. */
export function drawnOpening(outline: Position[], from: Position, to: Position, lines: [Position, Position][] = []): Opening | null {
  const { into } = openingFrame(outline);
  const [a, b] = [into(from), into(to)];
  return openingAt(outline, { x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) }, lines);
}
export function usualOpening(outline: Position[], at: Position, lines: [Position, Position][] = []): Opening | null {
  const [x, y] = openingFrame(outline).into(at);
  const half = USUAL_OPENING_M / 2;
  return openingAt(outline, { x0: x - half, x1: x + half, y0: y - half, y1: y + half }, lines);
}

/** Which opening is at a point, or null. */
export function openingOver(outline: Position[], openings: readonly Opening[] | undefined, at: Position): number | null {
  const [x, y] = openingFrame(outline).into(at);
  const i = (openings ?? []).findIndex((o) => {
    const { box } = openingSize(outline, o);
    return x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1;
  });
  return i < 0 ? null : i;
}

/** The corners of an opening where it stops at the wall, to draw it. */
export const openingCorners = (outline: Position[], opening: Opening): Position[] => cornersOf(openingSize(outline, opening).box).map(openingFrame(outline).back);

/** 'Courtyard 1', 'Notch 2', counted together so each has its own number. */
export const openingName = (o: Opening, i: number) => `${isNotch(o) ? 'Notch' : 'Courtyard'} ${i + 1}`;

const WAYS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
/** Where an opening sits in the building, in words. */
export function openingPlace(outline: Position[], opening: Opening): string {
  const { project } = localProjector(outline[0]);
  const middle = (ring: Position[]) => {
    const pts = ring.map(project);
    const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
    return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  };
  const [a, b] = [middle(outline), middle(openingCorners(outline, opening))];
  const [east, north] = [b[0] - a[0], b[1] - a[1]];
  const off = Math.hypot(east, north);
  return off < 3 ? 'in the middle' : `${Math.round(off)} m ${WAYS[(Math.round(Math.atan2(east, north) / (Math.PI / 4)) + 8) % 8]} of the middle`;
}
