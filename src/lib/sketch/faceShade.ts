import type { Position } from '../geo';
import { insideRing, signedAreaM } from './clip';
import { wallsIn } from './openings';
import { localProjector, type Metres } from './projection';
import { clipTo, convexPieces, facingOf, planeThrough } from './roofs';
import { MIN_SUN_ALTITUDE_DEG, castOnPlane, type ShadowPart } from './shadow';
import type { SunPosition } from './sun';

export interface HighPoint {
  at: Position;
  heightM: number;
}

/** A piece of building with an outline of its own. Everything under its top is solid, but it only shows from `bottomM` up. */
export interface Solid extends ShadowPart {
  bottomM: number;
  /** The upright parts of its roof, anticlockwise from outside. */
  gables?: HighPoint[][];
}

/** A flat, convex patch of wall or roof in shade, anticlockwise from outside. */
export interface Shade {
  points: HighPoint[];
  /** The solid it lies on. */
  on: number;
}

type P3 = [x: number, y: number, z: number];
/** A convex piece of the top of a solid, as seen from above. */
interface Lid {
  on: number;
  ring: Metres[];
  heightAt(p: Metres): number;
  topM: number;
}

/** Less than this between two heights, or two places, is taken as touching. */
const TOUCH_M = 0.02;
const EPS = 1e-6;

const minus = (a: Metres, b: Metres): Metres => [a[0] - b[0], a[1] - b[1]];
const dot = (a: Metres, b: Metres) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Metres, b: Metres) => a[0] * b[1] - a[1] * b[0];
const ccw = (ring: Metres[]) => (signedAreaM(ring) < 0 ? [...ring].reverse() : ring);

function planeOf(points: P3[]): (p: Metres) => number {
  const flat = points.map(([x, y]): Metres => [x, y]);
  // Three corners well apart, so the slope is worked out from a sound triangle.
  const area = (i: number) => Math.abs(signedAreaM([flat[0], flat[i], flat[i + 1]]));
  const k = Array.from({ length: flat.length - 2 }, (_, i) => i + 1).reduce((a, b) => (area(b) > area(a) ? b : a), 1);
  const [a, b, c] = planeThrough([flat[0], flat[k], flat[k + 1]], [points[0][2], points[k][2], points[k + 1][2]]);
  return (p) => a * p[0] + b * p[1] + c;
}

/** The stretch of a ray inside a convex ring, as distances from its start. */
function through(ring: Metres[], from: Metres, way: Metres): [number, number] | null {
  let [lo, hi] = [-Infinity, Infinity];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const e = minus(ring[(i + 1) % ring.length], a);
    // Inside is to the left of each edge.
    const [side, turn] = [cross(e, minus(from, a)), cross(e, way)];
    if (Math.abs(turn) < 1e-12) {
      if (side < 0) return null;
    } else if (turn > 0) lo = Math.max(lo, -side / turn);
    else hi = Math.min(hi, -side / turn);
  }
  return hi > lo ? [lo, hi] : null;
}

/**
 * The shade on the walls and roofs of the buildings: what they cast on each other and on themselves, and the faces turned
 * from the sun. Patches on one face never overlap. Shade that ends up inside a building is not always left out, because it can't be seen.
 */
export function faceShade(solids: Solid[], sun: SunPosition): Shade[] {
  const origin = solids[0]?.rings[0]?.[0];
  if (!origin || sun.altitudeDeg < MIN_SUN_ALTITUDE_DEG) return [];
  const { project, unproject } = localProjector(origin);
  const [azimuth, altitude] = [sun.azimuthDeg, sun.altitudeDeg].map((d) => (d * Math.PI) / 180);
  const toSun: Metres = [Math.sin(azimuth), Math.cos(azimuth)];
  const climb = Math.tan(altitude);
  const placed = (points: HighPoint[]) => points.map(({ at, heightM }): P3 => [...project(at), heightM]);
  const high = ([x, y, z]: P3): HighPoint => ({ at: unproject([x, y]), heightM: z });

  const lids = solids.flatMap((s, on): Lid[] => {
    if (s.slopes?.length)
      return s.slopes.map((face) => {
        const points = placed(face);
        return { on, ring: ccw(points.map(([x, y]): Metres => [x, y])), heightAt: planeOf(points), topM: Math.max(...points.map((p) => p[2])) };
      });
    return s.rings.flatMap((ring) => convexPieces(ccw(ring.map(project)))).map((ring) => ({ on, ring, heightAt: () => s.heightM, topM: s.heightM }));
  });
  const topOf = solids.map((_, i) => Math.max(...lids.flatMap((l) => (l.on === i ? [l.topM] : []))));

  const onRoof = (on: number, points: P3[], ring: Metres[], own: HighPoint[][]): Shade[] => {
    const lowM = Math.min(...points.map((p) => p[2]));
    const parts: ShadowPart[] = solids.filter((_, j) => j !== on && topOf[j] > lowM + TOUCH_M);
    if (own.length) parts.push({ rings: [], heightM: 0, slopes: own });
    if (!parts.length) return [];
    const plane = planeOf(points);
    const cast = castOnPlane(parts, sun, (at) => plane(project(at)), origin);
    const windows = convexPieces(ring);
    return cast.flatMap((piece) => {
      const flat = ccw(piece.map(project));
      return windows.flatMap((w) => clipTo([flat], w)).map((r) => ({ on, points: r.map((p) => high([...p, plane(p)])) }));
    });
  };

  const onWall = (on: number, points: P3[]): Shade[] => {
    const [nx, ny] = facingOf(points);
    const whole: Shade[] = [{ on, points: points.map(high) }];
    // Along the wall, to the right as seen from outside.
    const along: Metres = [-ny, nx];
    const from: Metres = [points[0][0], points[0][1]];
    const inWall = points.map(([x, y, z]): Metres => [dot(minus([x, y], from), along), z]);
    const [s0, s1] = [Math.min(...inWall.map((p) => p[0])), Math.max(...inWall.map((p) => p[0]))];
    const [lowM, highM] = [Math.min(...inWall.map((p) => p[1])), Math.max(...inWall.map((p) => p[1]))];
    if (s1 - s0 < TOUCH_M || highM - lowM < TOUCH_M) return [];
    const at = (s: number): Metres => [from[0] + along[0] * s, from[1] + along[1] * s];
    // A wall between two blocks can't be seen.
    const covered = [0.02, 0.5, 0.98].every((share) => {
      const p = at(s0 + (s1 - s0) * share);
      const out: Metres = [p[0] + nx * TOUCH_M, p[1] + ny * TOUCH_M];
      return lids.some((l) => l.on !== on && insideRing(out, l.ring) && l.heightAt(out) > highM - TOUCH_M);
    });
    if (covered) return [];
    const facing = nx * toSun[0] + ny * toSun[1];
    if (facing <= EPS) return whole;

    const near = lids.filter((l) => l.topM > lowM && l.ring.some((c) => (nx * (c[0] - from[0]) + ny * (c[1] - from[1])) > TOUCH_M));
    const turn = cross(along, toSun);
    const corners = near.flatMap((l) => l.ring.map((c) => cross(minus(c, from), toSun) / turn));
    const stops = [s0, ...corners.filter((s) => s > s0 + EPS && s < s1 - EPS).sort((a, b) => a - b), s1];
    /** How high up the wall each lid keeps the sun off at one place. Between corners all of these run straight. */
    const reach = (s: number) =>
      near.map((l): [number, number] => {
        const hit = through(l.ring, at(s), toSun);
        if (!hit || hit[1] < TOUCH_M) return [-Infinity, -Infinity];
        return [Math.max(0, hit[0]), hit[1]].map((d) => l.heightAt([at(s)[0] + toSun[0] * d, at(s)[1] + toSun[1] * d]) - d * climb) as [number, number];
      });
    const windows = convexPieces(inWall);
    const patches: Metres[][] = [];
    for (let i = 1; i < stops.length; i++) {
      const [a, b] = [stops[i - 1], stops[i]];
      if (b - a < EPS) continue;
      const inset = (b - a) * 1e-4;
      const [first, last] = [reach(a + inset).flat(), reach(b - inset).flat()];
      const lines = first.flatMap((k, n): [number, number][] => (Number.isFinite(k) && Number.isFinite(last[n]) && Math.max(k, last[n]) > lowM ? [[k, last[n]]] : []));
      if (!lines.length) continue;
      lines.push([lowM, lowM]);
      const crossings = lines.flatMap(([p, q], n) => lines.slice(n + 1).flatMap(([r, t]) => ((p - r) * (q - t) < 0 ? [(p - r) / (p - r - (q - t))] : [])));
      const cuts = [0, ...crossings.sort((x, y) => x - y), 1];
      const value = ([p, q]: [number, number], share: number) => p + (q - p) * share;
      for (let k = 1; k < cuts.length; k++) {
        const [f, t] = [cuts[k - 1], cuts[k]];
        if (t - f < EPS) continue;
        const top = lines.reduce((x, y) => (value(y, (f + t) / 2) > value(x, (f + t) / 2) ? y : x));
        if (value(top, (f + t) / 2) <= lowM + EPS) continue;
        const [l, r] = [a + (b - a) * f, a + (b - a) * t];
        patches.push([[l, lowM], [r, lowM], [r, Math.max(lowM, value(top, t))], [l, Math.max(lowM, value(top, f))]]);
      }
    }
    return patches.flatMap((p) => windows.flatMap((w) => clipTo([p], w))).map((p) => ({ on, points: p.map(([s, z]) => high([...at(s), z])) }));
  };

  return solids.flatMap((solid, on) => {
    const roofs = solid.slopes?.length
      ? solid.slopes.flatMap((face, i) => {
          const points = placed(face);
          const n = facingOf(points);
          if (n[0] * toSun[0] + n[1] * toSun[1] + n[2] * climb <= EPS) return [{ on, points: face }];
          return onRoof(on, points, ccw(points.map(([x, y]): Metres => [x, y])), solid.slopes!.filter((_, k) => k !== i));
        })
      : solid.rings.flatMap((r) => {
          const ring = ccw(r.map(project));
          return onRoof(on, ring.map((p): P3 => [...p, solid.heightM]), ring, []);
        });
    const walls = solid.rings.flatMap((r) => wallsIn(ccw(r.map(project)))).map(([a, b]): P3[] => [[...a, solid.bottomM], [...b, solid.bottomM], [...b, solid.heightM], [...a, solid.heightM]]);
    return [...roofs, ...[...walls, ...(solid.gables ?? []).map(placed)].flatMap((w) => onWall(on, w))];
  });
}
