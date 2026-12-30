import type { PolygonGeometry, Position } from '../geo';
import type { Split } from './blocks';
import type { KeptHome, Layout } from './layout';
import { insideRing, signedAreaM } from './clip';
import { segmentDistance } from './measure';
import { localProjector, type Metres } from './projection';
import { outersOf, ringInsideParcel } from './pushPull';
import type { Building } from './state';

/** Where a copy lands if there is room. It is the Clause 57 distance between facing main windows, and a guess for every other code. */
export const COPY_GAP_M = 9;
const TIGHTER_GAPS_M = [6, 3];
/** Buildings never get closer than this by dragging, the same as walls and the boundary. */
const CLEAR_M = 0.02;
/** A held building backs off this much, so it can slide along whatever stopped it. */
const BACK_OFF_M = 0.001;
const COPY_REACH = 4;
const GAP_REACH_M = 200;
const PASSES = 16;
/** Directions tried when sliding along what is in the way: enough for corners, few enough to keep a drag smooth. */
const MOST_SLIDES = 6;
const TURN_SNAP_DEG = 4;
/** Neighbouring gaps closer than this already count as even. */
const EVEN_M = 0.05;

const minus = (a: Metres, b: Metres): Metres => [a[0] - b[0], a[1] - b[1]];
const plus = (a: Metres, b: Metres, k = 1): Metres => [a[0] + b[0] * k, a[1] + b[1] * k];
const dot = (a: Metres, b: Metres) => a[0] * b[0] + a[1] * b[1];
const size = (a: Metres) => Math.hypot(a[0], a[1]);
const edgesOf = (ring: Metres[]) => ring.map((p, i): [Metres, Metres] => [p, ring[(i + 1) % ring.length]]);

/** A shift in metres (east, north), after a turn in degrees about a point. Anticlockwise from above is positive. */
export interface Motion {
  shift: Metres;
  turnDeg: number;
  about: Position;
}

export function moverOf({ shift, turnDeg, about }: Motion): (p: Position) => Position {
  const { project, unproject } = localProjector(about);
  const [c, s] = [Math.cos((turnDeg * Math.PI) / 180), Math.sin((turnDeg * Math.PI) / 180)];
  return (p) => {
    const [x, y] = project(p);
    return unproject([x * c - y * s + shift[0], x * s + y * c + shift[1]]);
  };
}

const moveSplit = (split: Split, move: (p: Position) => Position): Split =>
  'cut' in split ? { cut: [move(split.cut[0]), move(split.cut[1])], left: moveSplit(split.left, move), right: moveSplit(split.right, move) } : split;

/** Bearings run clockwise from north, turns the other way. */
const turnBearing = (deg: number, turnDeg: number) => (((deg - turnDeg) % 360) + 360) % 360;
const turnFacing = <T extends { facingDeg?: number }>(s: T, turnDeg: number): T => (s.facingDeg === undefined ? s : { ...s, facingDeg: turnBearing(s.facingDeg, turnDeg) });

const moveLayout = ({ cores, corridors, kept, ...rest }: Layout, move: (p: Position) => Position, turnDeg: number): Layout => ({
  ...rest,
  ...(cores ? { cores: cores.map((c) => ({ ...c, at: move(c.at), ...(c.turn ? { turn: { ...c.turn, liftDeg: turnBearing(c.turn.liftDeg, turnDeg) } } : {}) })) } : {}),
  ...(corridors ? { corridors: corridors.map(move) } : {}),
  ...(kept ? { kept: kept.map(([a, b]): KeptHome => [move(a), move(b)]) } : {}),
});

type Carry = { [K in keyof Required<Building>]: (value: NonNullable<Building[K]>, move: (p: Position) => Position, turnDeg: number) => NonNullable<Building[K]> };
const same = <T,>(value: T) => value;
/** How each part of a building moves with it. A new field on a building must be added here: anything holding a map position has to move too. */
const CARRY: Carry = {
  buildingType: same,
  mode: same,
  suggestions: same,
  confirmed: same,
  uses: same,
  stepped: same,
  ring: (ring, move) => ring.map(move),
  snap: (snap, move) => ({ ...snap, original: snap.original.map(move) }),
  split: moveSplit,
  entrances: (doors, move) => doors.map(move),
  steps: (steps, _move, turnDeg) => (turnDeg ? steps.map((s) => turnFacing(s, turnDeg)) : steps),
  roofs: (roofs, _move, turnDeg) => (turnDeg ? roofs.map((r) => turnFacing(r, turnDeg)) : roofs),
  layout: moveLayout,
  openings: (openings, move) => openings.map((o) => ({ ...o, ring: o.ring.map(move) })),
};

export function moveBuilding<B extends Building>(building: B, motion: Motion): B {
  const move = moverOf(motion);
  const moved = Object.entries(CARRY).flatMap(([key, carry]) => {
    const value = building[key as keyof Building];
    return value === undefined ? [] : [[key, (carry as (v: unknown, m: typeof move, turnDeg: number) => unknown)(value, move, motion.turnDeg)]];
  });
  return { ...building, ...Object.fromEntries(moved) };
}

export function centreOf(ring: Position[]): Position {
  const { project, unproject } = localProjector(ring[0]);
  const m = ring.map(project);
  const area = signedAreaM(m);
  if (Math.abs(area) < 1e-6) return ring[0];
  let [x, y] = [0, 0];
  for (const [a, b] of edgesOf(m)) {
    const k = a[0] * b[1] - b[0] * a[1];
    x += (a[0] + b[0]) * k;
    y += (a[1] + b[1]) * k;
  }
  return unproject([x / (6 * area), y / (6 * area)]);
}

export interface Gap {
  m: number;
  /** The closest points: on the first ring, then on the second. */
  from: Position;
  to: Position;
}

function closestOn(p: Metres, [a, b]: [Metres, Metres]): Metres {
  const d = minus(b, a);
  const len2 = dot(d, d);
  return plus(a, d, len2 ? Math.max(0, Math.min(1, dot(minus(p, a), d) / len2)) : 0);
}

const overlapsM = (a: Metres[], b: Metres[]) =>
  insideRing(a[0], b) || insideRing(b[0], a) || edgesOf(a).some((e) => edgesOf(b).some((f) => segmentDistance(e, f) === 0));

/** The clear distance between two outlines. 0 when they touch or overlap. */
export function gapBetween(a: Position[], b: Position[]): Gap {
  const { project, unproject } = localProjector(a[0]);
  const [m, n] = [a.map(project), b.map(project)];
  let best = { m: Infinity, from: m[0], to: n[0] };
  const consider = (from: Metres, to: Metres) => {
    const d = size(minus(to, from));
    if (d < best.m) best = { m: d, from, to };
  };
  for (const e of edgesOf(m)) for (const q of n) consider(closestOn(q, e), q);
  for (const f of edgesOf(n)) for (const p of m) consider(p, closestOn(p, f));
  return { m: overlapsM(m, n) ? 0 : best.m, from: unproject(best.from), to: unproject(best.to) };
}

/** The nearest of the other buildings, by its place in `others`. */
export function nearestGap(ring: Position[], others: Position[][]): (Gap & { index: number }) | null {
  return others.map((o, index) => ({ ...gapBetween(ring, o), index })).reduce<(Gap & { index: number }) | null>((best, g) => (best && best.m <= g.m ? best : g), null);
}

type Box = [number, number, number, number];
const boxOf = (ring: Position[]): Box => [Math.min(...ring.map((p) => p[0])), Math.min(...ring.map((p) => p[1])), Math.max(...ring.map((p) => p[0])), Math.max(...ring.map((p) => p[1]))];
/** More than CLEAR_M in degrees, either way. */
const CLEAR_DEG = 1e-6;
const apart = (a: Box, b: Box) => a[0] > b[2] + CLEAR_DEG || b[0] > a[2] + CLEAR_DEG || a[1] > b[3] + CLEAR_DEG || b[1] > a[3] + CLEAR_DEG;

/** Whether an outline runs into another one. Used to stop a pulled wall. */
export function hitsAny(ring: Position[], others: Position[][]): boolean {
  const box = boxOf(ring);
  const close = others.filter((o) => !apart(box, boxOf(o)));
  if (!close.length) return false;
  const { project } = localProjector(ring[0]);
  const a = ring.map(project);
  return close.some((o) => {
    const b = o.map(project);
    return insideRing(a[0], b) || insideRing(b[0], a) || edgesOf(a).some((e) => edgesOf(b).some((f) => segmentDistance(e, f) < CLEAR_M));
  });
}

/** Inside the lot and clear of the other buildings. */
export const hasRoom = (ring: Position[], parcel: PolygonGeometry | null, others: Position[][]) => (!parcel || ringInsideParcel(ring, parcel)) && !hitsAny(ring, others);

/** The largest share of the way, 0 to 1, that passes. 0 is taken to pass. */
export function furthest(passes: (t: number) => boolean): number {
  if (passes(1)) return 1;
  let [lo, hi] = [0, 1];
  for (let i = 0; i < PASSES; i++) {
    const mid = (lo + hi) / 2;
    if (passes(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

const shifted = (ring: Position[], shift: Metres) => ring.map(moverOf({ shift, turnDeg: 0, about: ring[0] }));
const turned = (ring: Position[], turnDeg: number) => ring.map(moverOf({ shift: [0, 0], turnDeg, about: centreOf(ring) }));

/** Directions of the walls and boundaries, as unit vectors, without repeats. */
function directions(rings: Metres[][]): Metres[] {
  const out: Metres[] = [];
  for (const [a, b] of rings.flatMap(edgesOf)) {
    const len = size(minus(b, a));
    if (len < 1) continue;
    const u: Metres = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    if (!out.some((v) => Math.abs(u[0] * v[1] - u[1] * v[0]) < 0.01)) out.push(u);
  }
  return out;
}

/**
 * How far a building dragged from `start` gets towards `want`. `at` is where the drag has got to so far. It stops at the
 * boundary and at other buildings, and slides along them. A building that starts outside or overlapping moves freely.
 */
export function dragShift(start: Position[], at: Metres, want: Metres, parcel: PolygonGeometry | null, others: Position[][]): { shift: Metres; held: boolean } {
  const fits = (s: Metres) => hasRoom(shifted(start, s), parcel, others);
  if (fits(want) || !fits(at)) return { shift: want, held: false };
  const go = (from: Metres, to: Metres): Metres => {
    const way = minus(to, from);
    const len = size(way);
    const t = furthest((k) => fits(plus(from, way, k)));
    return t === 1 || len === 0 ? to : plus(from, way, Math.max(0, t - BACK_OFF_M / len));
  };
  const { project } = localProjector(start[0]);
  const ways = directions([start.map(project), ...others.map((o) => o.map(project)), ...(parcel ? outersOf(parcel, project) : [])]);
  let shift = go(at, want);
  for (let round = 0; round < 2; round++) {
    const left = minus(want, shift);
    const best = [...ways].sort((u, v) => Math.abs(dot(left, v)) - Math.abs(dot(left, u))).slice(0, MOST_SLIDES);
    const tries = best.map((u) => go(shift, plus(shift, u, dot(left, u))));
    shift = tries.reduce((near, s) => (size(minus(want, s)) < size(minus(want, near)) ? s : near), shift);
  }
  return { shift, held: true };
}

/** The direction of the longest wall, in degrees anticlockwise from east. */
export function mainAngleDeg(ring: Position[]): number {
  const { project } = localProjector(ring[0]);
  const [a, b] = edgesOf(ring.map(project)).reduce((best, e) => (size(minus(e[1], e[0])) > size(minus(best[1], best[0])) + 1e-6 ? e : best));
  return (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
}

/** The turn to the nearest quarter turn, -45 to 45 degrees. */
export const quarter = (deg: number) => ((((deg + 45) % 90) + 90) % 90) - 45;

/** Whole degrees, or lined up with a boundary or another building when within a few degrees of that. */
function lineUp(start: Position[], wantDeg: number, parcel: PolygonGeometry | null, others: Position[][]): number {
  const { project } = localProjector(start[0]);
  const now = mainAngleDeg(start) + wantDeg;
  const off = directions([...others.map((o) => o.map(project)), ...(parcel ? outersOf(parcel, project) : [])])
    .map(([x, y]) => quarter((Math.atan2(y, x) * 180) / Math.PI - now))
    .reduce((best, d) => (Math.abs(d) < Math.abs(best) ? d : best), Infinity);
  return Math.abs(off) <= TURN_SNAP_DEG ? wantDeg + off : Math.round(wantDeg);
}

/** Like dragShift, for turning about the middle of the building. */
export function dragTurn(start: Position[], atDeg: number, wantDeg: number, parcel: PolygonGeometry | null, others: Position[][], snap = true): { turnDeg: number; held: boolean } {
  const fits = (deg: number) => hasRoom(turned(start, deg), parcel, others);
  const want = snap ? lineUp(start, wantDeg, parcel, others) : wantDeg;
  if (fits(want) || !fits(atDeg)) return { turnDeg: want, held: false };
  return { turnDeg: atDeg + (want - atDeg) * furthest((k) => fits(atDeg + (want - atDeg) * k)), held: true };
}

const spanAlong = (ring: Metres[], u: Metres): [number, number] => {
  const at = ring.map((p) => dot(p, u));
  return [Math.min(...at), Math.max(...at)];
};

/** The shift to the nearest free spot for a copy, in rows square to the building. null when the lot has no room. */
export function copyShift(ring: Position[], parcel: PolygonGeometry | null, others: Position[][]): Metres | null {
  const angle = (mainAngleDeg(ring) * Math.PI) / 180;
  const u: Metres = [Math.cos(angle), Math.sin(angle)];
  const v: Metres = [-u[1], u[0]];
  const m = ring.map(localProjector(ring[0]).project);
  const [w, d] = [u, v].map((axis) => {
    const [lo, hi] = spanAlong(m, axis);
    return hi - lo;
  });
  const steps = Array.from({ length: 2 * COPY_REACH + 1 }, (_, i) => i - COPY_REACH);
  for (const gap of [COPY_GAP_M, ...TIGHTER_GAPS_M]) {
    const spots = steps
      .flatMap((i) => steps.map((j) => ({ i, j, shift: plus([u[0] * i * (w + gap), u[1] * i * (w + gap)], v, j * (d + gap)) })))
      .filter(({ i, j }) => i !== 0 || j !== 0)
      .sort((a, b) => size(a.shift) - size(b.shift));
    const free = spots.find(({ shift }) => hasRoom(shifted(ring, shift), parcel, [ring, ...others]));
    if (free) return free.shift;
  }
  return null;
}

/**
 * The shortest straight shift that sets the distance to the nearest other building, trying directly towards or away from
 * it and along the building's own walls. When the lot has no room for that, it goes as far as it can.
 */
export function gapShift(ring: Position[], wantM: number, parcel: PolygonGeometry | null, others: Position[][]): Metres | null {
  const near = nearestGap(ring, others);
  if (!near || near.m < CLEAR_M) return null;
  const want = Math.max(CLEAR_M, wantM);
  const wider = want > near.m;
  const { project } = localProjector(ring[0]);
  const line = minus(project(near.from), project(near.to));
  const angle = (mainAngleDeg(ring) * Math.PI) / 180;
  const u: Metres = [Math.cos(angle), Math.sin(angle)];
  const ways: Metres[] = [[line[0] / size(line), line[1] / size(line)], u, [-u[1], u[0]]];
  const by = (way: Metres, t: number): Metres => [way[0] * t, way[1] * t];
  const reached = (way: Metres, t: number) => {
    const { m } = gapBetween(shifted(ring, by(way, t)), others[near.index]);
    return wider ? m >= want : m <= want;
  };
  const shifts = ways
    .flatMap((w): Metres[] => [w, by(w, -1)])
    .flatMap((way): Metres[] => {
      const steps = Array.from({ length: GAP_REACH_M }, (_, i) => i + 1);
      const past = steps.find((t) => reached(way, t));
      if (past === undefined) return [];
      return [by(way, past - 1 + furthest((k) => !reached(way, past - 1 + k)))];
    })
    .sort((a, b) => size(a) - size(b));
  const started = hasRoom(ring, parcel, others);
  const closest = others.map((o) => Math.min(want, gapBetween(ring, o).m) - BACK_OFF_M);
  const good = shifts.find((s) => {
    const moved = shifted(ring, s);
    return (!started || hasRoom(moved, parcel, others)) && others.every((o, i) => i === near.index || gapBetween(moved, o).m >= closest[i]);
  });
  if (good) return good;
  const direct = by(ways[0], want - near.m);
  return by(direct, furthest((k) => hasRoom(shifted(ring, by(direct, k)), parcel, others)));
}

/** Shifts that make the gaps in a row of three or more equal. The two end buildings stay put. null when there is nothing to do or no room. */
export function evenShifts(rings: Position[][], parcel: PolygonGeometry | null): Metres[] | null {
  if (rings.length < 3) return null;
  const { project } = localProjector(rings[0][0]);
  const m = rings.map((r) => r.map(project));
  const middles = rings.map((r) => project(centreOf(r)));
  let row: Metres = [0, 0];
  for (const a of middles) for (const b of middles) if (size(minus(b, a)) > size(row)) row = minus(b, a);
  const len = size(row);
  if (len < 1) return null;
  const u: Metres = [row[0] / len, row[1] / len];
  const spans = m.map((r, i) => ({ i, span: spanAlong(r, u), at: dot(middles[i], u) })).sort((a, b) => a.at - b.at);
  const [first, last] = [spans[0], spans[spans.length - 1]];
  const inner = spans.slice(1, -1);
  const gap = (last.span[0] - first.span[1] - inner.reduce((n, s) => n + s.span[1] - s.span[0], 0)) / (spans.length - 1);
  if (gap < CLEAR_M) return null;
  const shifts = rings.map((): Metres => [0, 0]);
  let from = first.span[1] + gap;
  let most = 0;
  for (const { i, span } of inner) {
    const by = from - span[0];
    shifts[i] = [u[0] * by, u[1] * by];
    most = Math.max(most, Math.abs(by));
    from += span[1] - span[0] + gap;
  }
  if (most < EVEN_M) return null;
  const after = rings.map((r, i) => shifted(r, shifts[i]));
  return after.every((r, i) => hasRoom(r, parcel, after.filter((_, j) => j !== i))) ? shifts : null;
}
