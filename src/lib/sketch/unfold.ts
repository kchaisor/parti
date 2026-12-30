import { SKEW_DEG, bendsOf, type Bend } from './bends';
import { cutRing } from './blocks';
import { insideRing, selfIntersects, signedAreaM } from './clip';
import { pointSegmentDistance } from './measure';
import type { Metres } from './projection';

/**
 * A building whose wings meet at an angle, swung out straight so it can be planned like any other. Each wing keeps its true
 * size. Along the seam of a bend, floor on the inside is lost and floor on the outside is gained.
 */
export interface Unfolded {
  /** The outline on the straightened plan. */
  ring: Metres[];
  bends: Fold[];
  /** The seam of each bend, in the same order, as drawn. */
  seams: [Metres, Metres][];
  /** From the straightened plan to the ground, and back. */
  fold(p: Metres): Metres;
  unfold(p: Metres): Metres;
  /** The outline of a block or courtyard, on the plan. It gets a corner wherever it crosses a seam. */
  unfoldRing(ring: Metres[]): Metres[];
  /** A shape on the plan, as drawn: it turns where it crosses a bend, and stops at the seam. */
  foldRing(ring: Metres[]): Metres[];
  /** How far a direction at this point is turned, in radians. */
  turnAt(p: Metres): number;
}

/** A bend on the straightened plan. `axis` is the way the wings run through it. */
export interface Fold {
  axis: 0 | 1;
  at: number;
  /** Across the wings: the inner corner and the outer wall, lowest first. */
  lo: number;
  hi: number;
  /** How far short of `at` the wing really stops, this far across: the wing before it, then the one after. Less than 0 when it carries on past. */
  short: { before: Profile; after: Profile };
}
/** Points of a line, by how far across they are. */
type Profile = [across: number, short: number][];

const ON_SEAM_M = 0.005;
const JUST_OFF_M = 0.001;

const near = (p: Metres, q: Metres, m = ON_SEAM_M) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= m;
const edgesOf = (ring: Metres[]) => ring.map((p, i): [Metres, Metres] => [p, ring[(i + 1) % ring.length]]);
const angleOf = ([a, b]: [Metres, Metres]) => Math.atan2(b[1] - a[1], b[0] - a[0]);
const lengthOf = ([a, b]: [Metres, Metres]) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const QUARTER = Math.PI / 2;
/** How far an angle is from the nearest quarter turn. */
const lean = (angle: number) => angle - Math.round(angle / QUARTER) * QUARTER;
/** A shorter wall than this may point any way. */
const SHORT_WALL_M = 1.5;
const longestOf = (walls: [Metres, Metres][]) => walls.reduce((a, b) => (lengthOf(b) > lengthOf(a) + 0.01 ? b : a));
const isSquareTo = (e: [Metres, Metres], angle: number) => lengthOf(e) < SHORT_WALL_M || Math.abs(lean(angleOf(e) - angle)) <= (SKEW_DEG * Math.PI) / 180;

export function shortAt(line: Profile, c: number): number {
  if (c <= line[0][0]) return line[0][1];
  for (let i = 1; i < line.length; i++) {
    const [[c0, s0], [c1, s1]] = [line[i - 1], line[i]];
    if (c <= c1) return s0 + ((s1 - s0) * (c - c0)) / (c1 - c0);
  }
  return line[line.length - 1][1];
}
/** What a seam does to the floor from c0 to c1 across: the most it cuts in, and the floor it takes. */
export function lossBetween(line: Profile, c0: number, c1: number): { mostM: number; areaM2: number } {
  const stops = [c0, ...line.map(([c]) => c).filter((c) => c > c0 && c < c1), c1];
  const shorts = stops.map((c) => shortAt(line, c));
  return { mostM: Math.max(...shorts), areaM2: stops.slice(1).reduce((sum, c, i) => sum + ((c - stops[i]) * (shorts[i] + shorts[i + 1])) / 2, 0) };
}

/** The stretches beside bends where a stair or a lobby would be cut by the seam, for floor from c0 to c1 across. */
export const seamGaps = (bends: Fold[], axis: 0 | 1, c0: number, c1: number): [number, number][] =>
  bends.flatMap((b): [number, number][] => {
    if (b.axis !== axis || c1 <= b.lo + ON_SEAM_M || c0 >= b.hi - ON_SEAM_M) return [];
    const most = (line: Profile) => Math.max(...[c0, c1].map((c) => Math.abs(shortAt(line, c))));
    return [[b.at - most(b.short.before), b.at + most(b.short.after)]];
  });

/** Whether a seam cuts through a rectangle on the plan, leaving out bends that wings run through the way of `except`. */
export const seamCuts = (bends: Fold[], r: { x0: number; x1: number; y0: number; y1: number }, except?: 0 | 1): boolean =>
  ([0, 1] as const).some((axis) => {
    const [x, y] = [[r.x0, r.x1], [r.y0, r.y1]];
    const [along, across] = axis === 0 ? [x, y] : [y, x];
    return axis !== except && seamGaps(bends, axis, across[0], across[1]).some(([from, to]) => along[1] > from + ON_SEAM_M && along[0] < to - ON_SEAM_M);
  });

interface Wing {
  ring: Metres[];
  /** Turned by this, then moved. */
  turn: number;
  move: Metres;
  plan: Metres[];
}

const turned = ([x, y]: Metres, by: number): Metres => [x * Math.cos(by) + y * Math.sin(by), y * Math.cos(by) - x * Math.sin(by)];

/** Without points that repeat the one before. */
const apart = (ring: Metres[]) => ring.filter((p, i) => !near(p, ring[(i + ring.length - 1) % ring.length], JUST_OFF_M));

/** The shape with a point wherever it passes over a corner of the building. */
const withCorners = (shape: Metres[], outline: Metres[]) =>
  edgesOf(shape).flatMap(([p, q]): Metres[] => {
    const over = outline.filter((c) => !near(c, p) && !near(c, q) && pointSegmentDistance(c, [p, q]) < ON_SEAM_M);
    return [p, ...over.sort((a, b) => lengthOf([p, a]) - lengthOf([p, b]))];
  });

const CORNER_M = 0.5;
const STEP_M = 2;

/** The outline cut into its wings along the seams. */
function wingsOf(outline: Metres[], found: Bend[]): Metres[][] | null {
  let parts = [outline];
  for (const { inner, outer } of found) {
    const i = parts.findIndex((r) => [inner, outer].every((p) => edgesOf(r).some((e) => pointSegmentDistance(p, e) < ON_SEAM_M)));
    const cut = i < 0 ? null : cutRing(parts[i], { a: inner, b: outer, from: 0, to: 0 });
    if (!cut) return null;
    parts = [...parts.slice(0, i), cut.left, cut.right, ...parts.slice(i + 1)];
  }
  return parts;
}

/** Walls this close to square with their wing count as square. */
const TRUE_RAD = 0.002;

/** The same outline with every wall square to its wing, turned about its far end from a dragged corner, or its middle. The same ring when nothing leans, null when it can't be done. */
function squaredWings(outline: Metres[], found: Bend[]): Metres[] | null {
  const parts = wingsOf(outline, found);
  if (!parts) return null;
  const walls = edgesOf(outline);
  const middle = ([a, b]: [Metres, Metres]): Metres => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const wingOf = walls.map((w) => parts.findIndex((r) => edgesOf(r).some((e) => pointSegmentDistance(middle(w), e) < ON_SEAM_M)));
  if (wingOf.includes(-1)) return null;
  // A wing points the way most of its wall length does, so one dragged corner does not turn it.
  const bases = parts.map((_, k) => {
    const own = walls.filter((_, i) => wingOf[i] === k);
    const agree = (w: [Metres, Metres]) => own.reduce((sum, o) => sum + (Math.abs(lean(angleOf(o) - angleOf(w))) < TRUE_RAD ? lengthOf(o) : 0), 0);
    return own.length ? angleOf(own.reduce((a, b) => (agree(b) > agree(a) + 0.01 ? b : a))) : 0;
  });
  if (!walls.every((w, i) => isSquareTo(w, bases[wingOf[i]]))) return null;
  const offs = walls.map((w, i) => lean(angleOf(w) - bases[wingOf[i]]));
  if (offs.every((o) => Math.abs(o) < TRUE_RAD)) return outline;
  const leans = (i: number) => Math.abs(offs[(i + offs.length) % offs.length]) >= TRUE_RAD;
  // A dragged corner tilts the walls on both sides of it. Their far ends are still where they were.
  const hinge = (w: [Metres, Metres], i: number) => (leans(i - 1) === leans(i + 1) ? middle(w) : leans(i - 1) ? w[1] : w[0]);
  const lines = walls.map((w, i) => ({ at: hinge(w, i), way: angleOf(w) - offs[i] }));
  const ring: Metres[] = [];
  for (const [i, line] of lines.entries()) {
    const before = lines[(i + lines.length - 1) % lines.length];
    const den = Math.sin(line.way - before.way);
    if (Math.abs(den) < 0.05) return null;
    const [dx, dy] = [line.at[0] - before.at[0], line.at[1] - before.at[1]];
    const t = (dx * Math.sin(line.way) - dy * Math.cos(line.way)) / den;
    ring.push([before.at[0] + Math.cos(before.way) * t, before.at[1] + Math.sin(before.way) * t]);
  }
  return selfIntersects(ring) ? null : ring;
}

/** Takes points on the walls of one ring to the walls of another, straight out from the `square` one so that inside walls stay straight. Other points stay. */
const wallToWall = (from: Metres[], to: Metres[], square: Metres[]) => (p: Metres): Metres => {
  const corner = from.findIndex((q) => near(p, q));
  if (corner >= 0) return to[corner];
  const i = edgesOf(from).findIndex((e) => pointSegmentDistance(p, e) < ON_SEAM_M);
  if (i < 0) return p;
  const [a, b] = [to[i], to[(i + 1) % to.length]];
  const way = angleOf(edgesOf(square)[i]);
  const along = (q: Metres) => q[0] * Math.cos(way) + q[1] * Math.sin(way);
  const t = Math.min(1, Math.max(0, (along(p) - along(a)) / (along(b) - along(a))));
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
};

/** null when the outline has no bends to straighten, or straightening them still leaves walls that are not close to square. */
export function unfold(drawn: Metres[]): Unfolded | null {
  const outline = signedAreaM(drawn) < 0 ? [...drawn].reverse() : drawn;
  const found = bendsOf(outline);
  if (!found.length) return null;
  const square = squaredWings(outline, found);
  if (!square) return null;
  if (square === outline) return unfoldSquare(outline, found);
  const again = bendsOf(square);
  const plan = again.length === found.length ? unfoldSquare(square, again) : null;
  if (!plan) return null;
  // Planned with the walls square, then each wall point goes back to where the wall was drawn.
  const [toWall, toSquare] = [wallToWall(square, outline, square), wallToWall(outline, square, square)];
  // Squaring can leave wings a little different in width. That step closes at the corner as drawn.
  const steps = again.filter((b) => !near(b.outer, b.corner) && near(b.outer, b.corner, STEP_M));
  const toDrawn = (p: Metres) => toWall(steps.find((b) => pointSegmentDistance(p, [b.outer, b.corner]) < ON_SEAM_M)?.corner ?? p);
  return {
    ...plan,
    seams: plan.seams.map(([a, b]) => [toDrawn(a), toDrawn(b)]),
    fold: (p) => toDrawn(plan.fold(p)),
    foldRing: (ring) => {
      const out = apart(withCorners(plan.foldRing(ring), square).map(toDrawn));
      // Where a dragged corner has closed the gap between two points, only the corner is left.
      const beside = (p: Metres) => outline.some((q) => !near(p, q) && near(p, q, CORNER_M));
      return selfIntersects(out) ? out.filter((p) => !beside(p)) : out;
    },
    unfold: (p) => plan.unfold(toSquare(p)),
    unfoldRing: (ring) => plan.unfoldRing(ring.map(toSquare)),
  };
}

function unfoldSquare(outline: Metres[], found: Bend[]): Unfolded | null {
  const parts = wingsOf(outline, found);
  if (!parts) return null;
  const isSeam = ([a, b]: [Metres, Metres]) => found.some((s) => (near(a, s.inner) && near(b, s.outer)) || (near(b, s.inner) && near(a, s.outer)));
  const isJog = ([a, b]: [Metres, Metres]) => found.some((s) => !near(s.outer, s.corner) && ((near(a, s.outer) && near(b, s.corner)) || (near(b, s.outer) && near(a, s.corner))));
  const wings: (Wing & { longest: number; base: number })[] = [];
  for (const ring of parts) {
    const walls = edgesOf(ring).filter((e) => !isSeam(e) && !isJog(e));
    if (!walls.length) return null;
    const long = longestOf(walls);
    const base = angleOf(long);
    if (!walls.every((e) => isSquareTo(e, base))) return null;
    wings.push({ ring, turn: base, move: [0, 0], plan: [], longest: lengthOf(long), base });
  }

  const root = wings.reduce((a, b) => (b.longest > a.longest + 0.01 ? b : a));
  const onPlan = (w: Wing, p: Metres): Metres => { const [x, y] = turned(p, w.turn); return [x + w.move[0], y + w.move[1]]; };
  const placed = new Set([root]);
  const folds: (Fold & { seam: Bend; c: { inner: number; outer: number; corner: number } })[] = [];
  const waiting = [...found];
  while (waiting.length) {
    const k = waiting.findIndex((s) => wings.some((w) => placed.has(w) && holds(w, s)));
    if (k < 0) return null;
    const [seam] = waiting.splice(k, 1);
    const sides = wings.filter((w) => holds(w, seam));
    const [from, to] = [sides.find((w) => placed.has(w)), sides.find((w) => !placed.has(w))];
    if (sides.length !== 2 || !from || !to) return null;
    // The wall into the inner corner belongs to one wing and the wall out of it to the other.
    const first = has(from, [seam.inner[0] - seam.into[0] * 0.1, seam.inner[1] - seam.into[1] * 0.1]);
    const [here, next] = first ? [seam.into, seam.out] : [seam.out, seam.into];
    const quarter = Math.round((Math.atan2(here[1], here[0]) - from.turn) / QUARTER) * QUARTER;
    const nextAngle = Math.atan2(next[1], next[0]);
    to.turn = to.base + Math.round((nextAngle - to.base) / QUARTER) * QUARTER - quarter;
    const middle: Metres = [(seam.inner[0] + seam.outer[0]) / 2, (seam.inner[1] + seam.outer[1]) / 2];
    const goal = onPlan(from, middle);
    const [mx, my] = turned(middle, to.turn);
    to.move = [goal[0] - mx, goal[1] - my];
    placed.add(to);

    const axis: 0 | 1 = Math.abs(Math.sin(quarter)) < 0.5 ? 0 : 1;
    const across = 1 - axis;
    const at = goal[axis];
    /** The walls run along the plan's axis one way or the other. The wing they come from is on the low side when that way is up. */
    const up = (axis === 0 ? Math.cos(quarter) : Math.sin(quarter)) > 0;
    const [before, after] = up === first ? [from, to] : [to, from];
    const c = (p: Metres) => (onPlan(from, p)[across] + onPlan(to, p)[across]) / 2;
    const [inner, outer] = [c(seam.inner), c(seam.outer)];
    const jog = !near(seam.outer, seam.corner);
    // The corner of the wider wing stands out past the narrower one.
    const wide = jog ? sides.find((w) => w.ring.some((p) => near(p, seam.corner))) : undefined;
    const corner = wide ? onPlan(wide, seam.corner)[across] : outer;
    const profile = (w: Wing, sign: 1 | -1): Profile =>
      ([[inner, seam.inner], [outer, seam.outer], ...(w === wide ? [[corner, seam.corner]] : [])] as [number, Metres][])
        .map(([at0, p]): [number, number] => [at0, sign * (at - onPlan(w, p)[axis])])
        .sort((p, q) => p[0] - q[0]);
    folds.push({ axis, at, lo: Math.min(inner, corner), hi: Math.max(inner, corner), short: { before: profile(before, 1), after: profile(after, -1) }, seam, c: { inner, outer, corner } });
  }

  /** Seam corners land on the bend's line. Everything else keeps its place in its wing. */
  const spot = (p: Metres, w: Wing): Metres => {
    for (const f of folds) {
      const c = near(p, f.seam.inner) ? f.c.inner : near(p, f.seam.outer) ? f.c.outer : near(p, f.seam.corner) ? f.c.corner : null;
      if (c !== null) return f.axis === 0 ? [f.at, c] : [c, f.at];
    }
    return onPlan(w, p);
  };
  for (const w of wings) w.plan = w.ring.map((p) => spot(p, w));
  const wingWith = (p: Metres) => wings.find((w) => w.ring.some((q) => near(p, q))) ?? nearestBy(wings, p, (w) => w.ring);
  const ring = outline.flatMap((p, i): Metres[] => {
    const next = outline[(i + 1) % outline.length];
    // A seam that meets the middle of a wall puts a corner there.
    const extra = folds.filter((f) => !near(f.seam.outer, f.seam.corner) && pointSegmentDistance(f.seam.outer, [p, next]) < ON_SEAM_M).map((f) => f.seam.outer);
    extra.sort((a, b) => Math.hypot(a[0] - p[0], a[1] - p[1]) - Math.hypot(b[0] - p[0], b[1] - p[1]));
    return [p, ...extra].map((q) => spot(q, wingWith(q)));
  });
  if (selfIntersects(ring)) return null;

  const wingAt = (p: Metres) => nearestBy(wings, p, (w) => w.plan);
  const back = (w: Wing, p: Metres): Metres => turned([p[0] - w.move[0], p[1] - w.move[1]], -w.turn);
  const seamAt = (p: Metres) => folds.find((f) => Math.abs(p[f.axis] - f.at) < ON_SEAM_M && p[1 - f.axis] > f.lo - 1 && p[1 - f.axis] < f.hi + 1);
  const fold = (p: Metres): Metres => {
    const f = seamAt(p);
    if (!f) return back(wingAt(p), p);
    const c = p[1 - f.axis];
    const past = f.c.corner !== f.c.outer && (c - f.c.outer) * (f.c.outer - f.c.inner) > 0;
    const [a, b, ca, cb] = past ? [f.seam.outer, f.seam.corner, f.c.outer, f.c.corner] : [f.seam.inner, f.seam.outer, f.c.inner, f.c.outer];
    const t = (c - ca) / (cb - ca);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const foldRing = (shape: Metres[]): Metres[] => {
    // Corners go in where a wall crosses a bend.
    const whole = edgesOf(shape).flatMap(([p, q]): Metres[] => {
      const crossed = folds.flatMap((f): { t: number; at: Metres }[] => {
        const [a, b] = [p[f.axis] - f.at, q[f.axis] - f.at];
        if (Math.abs(a) < ON_SEAM_M && Math.abs(b) < ON_SEAM_M) {
          // Along the bend's line, past where a narrower wing stops.
          const t = (f.c.outer - p[1 - f.axis]) / (q[1 - f.axis] - p[1 - f.axis]);
          return t > 0 && t < 1 && f.c.corner !== f.c.outer ? [{ t, at: f.axis === 0 ? [f.at, f.c.outer] : [f.c.outer, f.at] }] : [];
        }
        if (Math.min(Math.abs(a), Math.abs(b)) < ON_SEAM_M || a > 0 === b > 0) return [];
        const t = a / (a - b);
        const c = p[1 - f.axis] + (q[1 - f.axis] - p[1 - f.axis]) * t;
        return c > f.lo - 0.1 && c < f.hi + 0.1 ? [{ t, at: f.axis === 0 ? [f.at, c] : [c, f.at] }] : [];
      });
      return [p, ...crossed.sort((x, y) => x.t - y.t).map((x) => x.at)];
    });
    let out: Metres[] | null = null;
    for (const f of folds) {
      const sides = shape.map((p) => (Math.abs(p[f.axis] - f.at) < ON_SEAM_M ? 0 : Math.sign(p[f.axis] - f.at)));
      const side = sides.find((s) => s !== 0);
      if (!side || sides.some((s) => s === -side)) continue;
      const line = side < 0 ? f.short.before : f.short.after;
      const middle: Metres = [0, 1].map((k) => shape.reduce((sum, p) => sum + p[k], 0) / shape.length) as Metres;
      if (middle[1 - f.axis] < f.lo || middle[1 - f.axis] > f.hi) continue;
      const cut = (p: Metres) => (p[f.axis] - f.at) * side - shortAt(line, p[1 - f.axis]);
      if (!shape.some((p, i) => sides[i] !== 0 && cut(p) < -JUST_OFF_M)) continue;
      // Too close to the inside of the bend: carried on past the seam, then cut off along it.
      const w = wingAt(middle);
      const beyond = f.at - side * (Math.max(...line.map(([, s]) => Math.abs(s))) + 1);
      const long = shape.map((p, i): Metres => (sides[i] ? p : f.axis === 0 ? [beyond, p[1]] : [p[0], beyond]));
      const kept = edgesOf(long).flatMap(([p, q]): Metres[] => {
        const [a, b] = [cut(p), cut(q)];
        const crossing: Metres[] = a > 0 === b > 0 ? [] : [[p[0] + ((q[0] - p[0]) * a) / (a - b), p[1] + ((q[1] - p[1]) * a) / (a - b)]];
        return [...(a > 0 ? [p] : []), ...crossing];
      });
      out = (kept.length ? kept : [long[0]]).map((p) => back(w, p));
    }
    const drawn = out ?? whole.map(fold);
    return apart(drawn);
  };
  return {
    ring,
    bends: folds.map(({ axis, at, lo, hi, short }) => ({ axis, at, lo, hi, short })),
    seams: folds.map(({ seam }) => [seam.inner, seam.outer]),
    fold,
    foldRing,
    unfold: toPlan,
    unfoldRing: (shape) =>
      edgesOf(shape).flatMap(([p, q]) => {
        const e: Metres = [q[0] - p[0], q[1] - p[1]];
        const crossed = folds.flatMap(({ seam: { inner, outer } }): number[] => {
          const s: Metres = [outer[0] - inner[0], outer[1] - inner[1]];
          const den = e[0] * s[1] - e[1] * s[0];
          if (Math.abs(den) < 1e-9) return [];
          const [dx, dy] = [inner[0] - p[0], inner[1] - p[1]];
          const [t, along] = [(dx * s[1] - dy * s[0]) / den, (dx * e[1] - dy * e[0]) / den];
          const margin = ON_SEAM_M / lengthOf([p, q]);
          return t > margin && t < 1 - margin && along > -1e-3 && along < 1 + 1e-3 ? [t] : [];
        });
        return [toPlan(p), ...crossed.sort((a, b) => a - b).map((t) => toPlan([p[0] + e[0] * t, p[1] + e[1] * t]))];
      }),
    turnAt: (p) => wingAt(p).turn,
  };

  function toPlan(p: Metres): Metres {
    const jog = folds.find((f) => f.c.corner !== f.c.outer && near(p, f.seam.corner));
    if (jog) return jog.axis === 0 ? [jog.at, jog.c.corner] : [jog.c.corner, jog.at];
    const w = nearestBy(wings, p, (o) => o.ring);
    const q = onPlan(w, p);
    const f = folds.find((o) => holds(w, o.seam) && q[1 - o.axis] > o.lo - 1 && q[1 - o.axis] < o.hi + 1 && reaches(o, w, q));
    if (!f) return q;
    const on = Math.min(pointSegmentDistance(p, [f.seam.inner, f.seam.outer]), pointSegmentDistance(p, [f.seam.outer, f.seam.corner])) < ON_SEAM_M;
    const at = f.at + (on ? 0 : sideOf(f, w) * JUST_OFF_M);
    return f.axis === 0 ? [at, q[1]] : [q[0], at];
  }

  /** 1 when the wing is on the high side of the bend. */
  function sideOf(f: (typeof folds)[number], w: Wing): 1 | -1 {
    const mean = w.plan.reduce((sum, p) => sum + p[f.axis], 0) / w.plan.length;
    return mean > f.at ? 1 : -1;
  }
  /** On the seam, or past the bend's line on the outside of it. */
  function reaches(f: (typeof folds)[number], w: Wing, q: Metres): boolean {
    const side = sideOf(f, w);
    const off = (q[f.axis] - f.at) * side;
    const short = shortAt(side < 0 ? f.short.before : f.short.after, q[1 - f.axis]);
    return Math.abs(off - short) < ON_SEAM_M || off < 0;
  }
}

const holds = (w: Wing, s: Bend) => [s.inner, s.outer].every((p) => w.ring.some((q) => near(p, q)));
const has = (w: Wing, p: Metres) => edgesOf(w.ring).some((e) => pointSegmentDistance(p, e) < ON_SEAM_M);
function nearestBy<W extends Wing>(wings: W[], p: Metres, ringOf: (w: W) => Metres[]): W {
  const inside = wings.find((w) => insideRing(p, ringOf(w)));
  if (inside) return inside;
  const off = (w: W) => Math.min(...edgesOf(ringOf(w)).map((e) => pointSegmentDistance(p, e)));
  return wings.reduce((a, b) => (off(b) < off(a) - 1e-6 ? b : a));
}
