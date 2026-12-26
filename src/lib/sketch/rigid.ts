import type { Position } from '../geo';
import { insideRing, selfIntersects, signedAreaM } from './clip';
import { localProjector, type Metres } from './projection';

/**
 * Fits a rigid shape to a rough outline: a true rectangle, or an L, T, U and so on with every corner square.
 * The simplest shape that stays close to the drawing wins. Shapes that are clearly angled or curved return null.
 */
export interface RigidShape {
  /** Direction of the first wall, in radians. Walls alternate between this and square to it. */
  angle: number;
  /** Where each wall sits, measured square to it. Even walls run along `angle`. */
  offsets: number[];
}

/**
 * How far the drawing may stray from the rigid shape, as a share of the building's size: at the worst point, and
 * averaged all round. Missing by a little everywhere means a circle, an oval or a deliberate octagon.
 */
export interface Tolerance {
  most: number;
  mean: number;
}

/** A loop drawn by hand. */
export const RIGID_FREEHAND: Tolerance = { most: 0.24, mean: 0.11 };
/** A building drawn in the tilted view, where depth is foreshortened. */
export const RIGID_FORM: Tolerance = { most: 0.3, mean: 0.13 };
/** Placed corners are more deliberate than a drawn loop. */
export const RIGID_PLACED: Tolerance = { most: 0.17, mean: 0.08 };

const MAX_CORNERS = 12;
/**
 * The same test on screen, for a drawn line. Far from you, or at a low angle, a small wobble is metres on the
 * ground, so a drawing that looks like a block passes on either measure.
 */
const ON_SCREEN = 0.13;
const ON_SCREEN_CUT = 0.06;
/** With enough corners any curve can be followed by steps, so shapes with more than four must fit closer. */
const EXTRA_CORNERS = 0.75;
const JOG = 0.15;
/** A straight wall at least this long and this far off square was meant to be angled, so it is never turned into a step. */
const SLANT_LENGTH = 0.42;
const SLANT_ANGLE = (25 * Math.PI) / 180;
const SAMPLES = 120;
/** Every direction, 3 degrees apart. Walls repeat each quarter turn. */
const TURN_STEPS = Array.from({ length: 30 }, (_, i) => ((i * 3 - 45) * Math.PI) / 180);
const POLISH = [0.03, 0.015, 0.007, 0.003];

const mod = (i: number, n: number) => ((i % n) + n) % n;

export function rigidRing({ angle, offsets }: RigidShape): Metres[] {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const n = offsets.length;
  return offsets.map((_, i) => {
    // Corner i is where wall i - 1 meets wall i.
    const [prev, here] = [offsets[mod(i - 1, n)], offsets[i]];
    const [x, y] = i % 2 === 0 ? [prev, here] : [here, prev];
    return [x * c - y * s, x * s + y * c];
  });
}

function distToRing(p: Metres, ring: Metres[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
  }
  return best;
}

function sample(ring: Metres[]): Metres[] {
  const len = ring.map((p, i) => Math.hypot(ring[(i + 1) % ring.length][0] - p[0], ring[(i + 1) % ring.length][1] - p[1]));
  const step = len.reduce((a, b) => a + b, 0) / SAMPLES;
  return ring.flatMap((p, i) => {
    const q = ring[(i + 1) % ring.length];
    const n = Math.max(1, Math.round(len[i] / step));
    return Array.from({ length: n }, (_, k): Metres => [p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
  });
}

const missOf = (points: Metres[], ring: Metres[]) => points.reduce((sum, p) => sum + distToRing(p, ring) ** 2, 0) / points.length;

function hasSlantedWall(ring: Metres[], angle: number, size: number, toScreen?: (p: Metres) => Metres): boolean {
  return ring.some((p, i) => {
    const q = ring[(i + 1) % ring.length];
    const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
    const length = Math.hypot(dx, dy);
    const quarters = Math.round((Math.atan2(dy, dx) - angle) / (Math.PI / 2));
    const straight = angle + (quarters * Math.PI) / 2;
    const slants = (a: Metres, b: Metres, to: Metres) => {
      const turn = Math.atan2(b[1] - a[1], b[0] - a[0]) - Math.atan2(to[1] - a[1], to[0] - a[0]);
      return Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) > SLANT_ANGLE;
    };
    const square: Metres = [p[0] + length * Math.cos(straight), p[1] + length * Math.sin(straight)];
    // It has to look slanted too: the tilt can turn a slightly crooked line into a big angle on the ground.
    return length > SLANT_LENGTH * size && slants(p, q, square) && (!toScreen || slants(toScreen(p), toScreen(q), toScreen(square)));
  });
}

interface Wall {
  along: boolean;
  offset: number;
  weight: number;
}

/** Neighbouring walls that run the same way become one. */
function mergeRuns(walls: Wall[]): Wall[] {
  const out: Wall[] = [];
  const join = (a: Wall, b: Wall): Wall => ({ along: a.along, offset: (a.offset * a.weight + b.offset * b.weight) / (a.weight + b.weight), weight: a.weight + b.weight });
  for (const w of walls) {
    const last = out[out.length - 1];
    if (last && last.along === w.along) out[out.length - 1] = join(last, w);
    else out.push(w);
  }
  if (out.length > 1 && out[0].along === out[out.length - 1].along) out[0] = join(out.pop()!, out[0]);
  return out;
}

/** Every rigid shape this outline could be at this angle, from the most corners to a rectangle. */
function shapesAt(ring: Metres[], angle: number, size: number): RigidShape[] {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const turned = ring.map(([x, y]): Metres => [x * c + y * s, -x * s + y * c]);
  let walls = mergeRuns(
    turned.map((p, i): Wall => {
      const q = turned[(i + 1) % turned.length];
      const [dx, dy] = [Math.abs(q[0] - p[0]), Math.abs(q[1] - p[1])];
      const along = dx >= dy;
      return { along, offset: along ? (p[1] + q[1]) / 2 : (p[0] + q[0]) / 2, weight: Math.max(Math.hypot(dx, dy), 1e-6) };
    }),
  );
  const out: RigidShape[] = [];
  while (walls.length >= 4) {
    const n = walls.length;
    const lengths = walls.map((_, i) => Math.abs(walls[mod(i + 1, n)].offset - walls[mod(i - 1, n)].offset));
    const shortest = lengths.indexOf(Math.min(...lengths));
    if (n === 4 || (n <= MAX_CORNERS && lengths[shortest] >= JOG * size)) {
      const first = walls.findIndex((w) => w.along);
      out.push({ angle, offsets: walls.map((_, i) => walls[mod(first + i, n)].offset) });
    }
    if (n === 4) break;
    walls = mergeRuns(walls.filter((_, i) => i !== shortest));
  }
  return out;
}

/** Turns and slides the walls until they run through the middle of the drawing. */
function polish(shape: RigidShape, points: Metres[], size: number): RigidShape {
  let best = shape;
  let least = missOf(points, rigidRing(best));
  const attempt = (next: RigidShape) => {
    const miss = missOf(points, rigidRing(next));
    if (miss < least) [best, least] = [next, miss];
  };
  for (const step of POLISH) {
    for (let pass = 0; pass < 3; pass++) {
      const before = least;
      for (const by of [step, -step]) {
        attempt({ ...best, angle: best.angle + by });
        best.offsets.forEach((_, i) => attempt({ ...best, offsets: best.offsets.map((o, k) => (k === i ? o + by * size : o)) }));
      }
      if (least === before) break;
    }
  }
  return best;
}

/** How far two outlines stray from each other, and how much the corners of `rigid` stick out of `ring` on average. */
function stray(rigid: Metres[], ring: Metres[], points: Metres[]) {
  return {
    most: Math.max(...points.map((p) => distToRing(p, rigid)), ...rigid.map((p) => distToRing(p, ring))),
    cut: rigid.reduce((sum, p) => sum + (insideRing(p, ring) ? 0 : distToRing(p, ring)), 0) / rigid.length,
  };
}

/** The closest rigid shape with each number of corners, fewest first, however far it is from the outline. */
function closestRigid(ring: Metres[]): RigidShape[] {
  const area = Math.abs(signedAreaM(ring));
  if (ring.length < 3 || area < 1) return [];
  let sx = 0;
  let sy = 0;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
    const turn = 4 * Math.atan2(dy, dx);
    // Long walls say more about the direction than short ones.
    const weight = dx * dx + dy * dy;
    sx += weight * Math.cos(turn);
    sy += weight * Math.sin(turn);
  });
  const base = Math.atan2(sy, sx) / 4;
  const points = sample(ring);

  const byCorners = new Map<number, { shape: RigidShape; miss: number }>();
  for (const turn of TURN_STEPS) {
    for (const shape of shapesAt(ring, base + turn, Math.sqrt(area))) {
      const miss = missOf(points, rigidRing(shape));
      const known = byCorners.get(shape.offsets.length);
      if (!known || miss < known.miss) byCorners.set(shape.offsets.length, { shape, miss });
    }
  }
  return [...byCorners]
    .sort((a, b) => a[0] - b[0])
    .map(([, { shape }]) => polish(shape, points, Math.sqrt(area)))
    .filter((shape) => !selfIntersects(rigidRing(shape)));
}

/**
 * The outline should be centred near the origin, so that turning it does not also move it.
 * `toScreen` gives where a point is seen, for outlines drawn by hand in the tilted view.
 */
export function rigidShape(ring: Metres[], tolerance: Tolerance, toScreen?: (p: Metres) => Metres): RigidShape | null {
  const area = Math.abs(signedAreaM(ring));
  const points = sample(ring);
  for (const fitted of closestRigid(ring)) {
    const rigid = rigidRing(fitted);
    if (rigid.length > 4 && hasSlantedWall(ring, fitted.angle, Math.sqrt(area), toScreen)) continue;
    const xs = fitted.offsets.filter((_, i) => i % 2 === 1);
    const ys = fitted.offsets.filter((_, i) => i % 2 === 0);
    const size = Math.min(Math.sqrt(area), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const ground = stray(rigid, ring, points);
    if (ground.most <= tolerance.most * size && ground.cut <= tolerance.mean * size * (rigid.length > 4 ? EXTRA_CORNERS : 1)) return fitted;
    if (!toScreen) continue;
    const seen = ring.map(toScreen);
    const screen = stray(rigid.map(toScreen), seen, sample(seen));
    const seenSize = Math.sqrt(Math.abs(signedAreaM(seen)));
    if (screen.most <= ON_SCREEN * seenSize && screen.cut <= ON_SCREEN_CUT * seenSize) return fitted;
  }
  return null;
}

/** The rigid version of a drawn outline, or null when it was clearly meant to be angled or curved. */
export function rigidOutline(ring: Position[], tolerance: Tolerance, toScreen?: (p: Position) => { x: number; y: number }): Position[] | null {
  if (ring.length < 3) return null;
  const mean = (k: 0 | 1) => ring.reduce((n, p) => n + p[k], 0) / ring.length;
  const local = localProjector([mean(0), mean(1)]);
  const seen =
    toScreen &&
    ((m: Metres): Metres => {
      const p = toScreen(local.unproject(m));
      return [p.x, p.y];
    });
  const shape = rigidShape(ring.map(local.project), tolerance, seen);
  return shape && rigidRing(shape).map(local.unproject);
}
