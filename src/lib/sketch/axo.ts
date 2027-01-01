import type { PolygonGeometry, Position } from '../geo';
import type { Ground } from '../ground';
import { insideRing, signedAreaM } from './clip';
import { wallsIn } from './openings';
import { facingOf } from './roofs';
import { localProjector, type Metres } from './projection';

/** A flat-topped piece of building, standing between two heights. */
export interface Solid {
  ring: Position[];
  base: number;
  height: number;
  colour: string;
}
/** A flat piece of a sloped roof, or an upright side of one, anticlockwise from outside. */
export interface Slope {
  points: { at: Position; z: number }[];
  colour: string;
}
/** One building, or a block of one: its outline, and everything stacked on it. */
export interface Standing {
  ring: Position[];
  solids: Solid[];
  /** The sloped roof on top of it all, with whatever comes up through that. */
  roof?: { slopes: Slope[]; through: { ring: Position[]; slopes: Slope[] }[] };
}
export interface Face {
  points: [number, number][];
  colour: string;
  /** 1 for a roof, less for a wall turned from the light. */
  light: number;
}
export interface Axo {
  lot: [number, number][][];
  /** The ground's contours, where they cross the lot. Empty on flat ground. */
  contours: [number, number][][];
  faces: Face[];
}
export type Box = [number, number, number, number];

const TILT = (38 * Math.PI) / 180;
/** Seen from beside the street front, so the front and one side both show. */
const ASIDE_DEG = 30;
const LIGHT = { top: 1, left: 0.78, right: 0.9 };

/** How far away the nearest part of an outline is, looking along the page at `across`. */
function nearestAt(ring: Metres[], across: number): number {
  return ring.reduce((near, a, i) => {
    const b = ring[(i + 1) % ring.length];
    if (a[0] > across === b[0] > across) return near;
    return Math.min(near, a[1] + ((across - a[0]) / (b[0] - a[0])) * (b[1] - a[1]));
  }, Infinity);
}

const SAMPLES = 9;
/** Whether the first outline stands in front of any of the second. */
function inFront(a: Metres[], b: Metres[]): boolean {
  const ends = (r: Metres[]) => [Math.min(...r.map((p) => p[0])), Math.max(...r.map((p) => p[0]))];
  const [[a0, a1], [b0, b1]] = [ends(a), ends(b)];
  const [from, to] = [Math.max(a0, b0), Math.min(a1, b1)];
  if (to - from < 1e-6) return false;
  return Array.from({ length: SAMPLES }, (_, i) => from + ((i + 0.5) / SAMPLES) * (to - from)).some((x) => {
    const [p, q] = [nearestAt(a, x), nearestAt(b, x)];
    return Number.isFinite(p) && Number.isFinite(q) && p < q;
  });
}

/** Furthest first, so each piece is drawn over the ones behind it. */
function backToFront<T extends { ring: Metres[] }>(items: T[], over = (a: T, b: T) => inFront(a.ring, b.ring)): T[] {
  const behind = items.map((a) => new Set(items.filter((b) => a !== b && over(a, b))));
  const left = items.map((_, i) => i);
  const out: T[] = [];
  while (left.length) {
    const [next] = left.splice(Math.max(0, left.findIndex((i) => !behind[i].size)), 1);
    behind.forEach((b) => b.delete(items[next]));
    out.push(items[next]);
  }
  return out;
}

/** How far apart the ground is looked at along a wall or a boundary. */
const GROUND_STEP_M = 2;

/** The points from `a` towards `b`, without `b`. */
function along(a: Metres, b: Metres): Metres[] {
  const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / GROUND_STEP_M));
  return Array.from({ length: n }, (_, i): Metres => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
}
const allAlong = (ring: Metres[]) => ring.flatMap((a, i) => along(a, ring[(i + 1) % ring.length]));

/** The stretches of a line that lie inside a ring. */
function stretchesIn(line: Metres[], ring: Metres[]): Metres[][] {
  const out: Metres[][] = [];
  let open: Metres[] | null = null;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const d: Metres = [b[0] - a[0], b[1] - a[1]];
    const at = (t: number): Metres => [a[0] + d[0] * t, a[1] + d[1] * t];
    const cuts = ring.flatMap((p, k) => {
      const q = ring[(k + 1) % ring.length];
      const e: Metres = [q[0] - p[0], q[1] - p[1]];
      const det = d[0] * e[1] - d[1] * e[0];
      if (Math.abs(det) < 1e-12) return [];
      const t = ((p[0] - a[0]) * e[1] - (p[1] - a[1]) * e[0]) / det;
      const s = ((p[0] - a[0]) * d[1] - (p[1] - a[1]) * d[0]) / det;
      return t > 0 && t < 1 && s >= 0 && s <= 1 ? [t] : [];
    });
    const stops = [0, ...cuts.sort((x, y) => x - y), 1];
    for (let k = 1; k < stops.length; k++) {
      if (!insideRing(at((stops[k - 1] + stops[k]) / 2), ring)) {
        open = null;
        continue;
      }
      if (!open) out.push((open = [at(stops[k - 1])]));
      open.push(at(stops[k]));
    }
  }
  return out;
}

/**
 * Draws buildings from above at a fixed angle, in metres, y down. `frontDeg` is the way the street front faces, from north.
 * On shaped ground heights count from its datum, and whatever is under the ground is left out.
 */
export function axoOf(buildings: Standing[], lot: PolygonGeometry, frontDeg: number | null, ground: Ground | null = null): Axo {
  const outers = (lot.type === 'Polygon' ? [lot.coordinates[0]] : (lot.coordinates as number[][][][]).map((p) => p[0])) as Position[][];
  const { project, unproject } = localProjector(outers[0][0]);
  const look = (((frontDeg ?? 180) + 180 + ASIDE_DEG) * Math.PI) / 180;
  const ahead: Metres = [Math.sin(look), Math.cos(look)];
  const turn = ([x, y]: Metres): Metres => [x * ahead[1] - y * ahead[0], x * ahead[0] + y * ahead[1]];
  /** The ground at a turned point, on the same scale as the buildings. */
  const groundAt = ([across, away]: Metres) => (ground ? ground.at(unproject([across * ahead[1] + away * ahead[0], away * ahead[1] - across * ahead[0]])) - ground.datumM : 0);
  const onPage = ([across, away]: Metres, z: number): [number, number] => [across, -away * Math.sin(TILT) - z * Math.cos(TILT)];

  const roofOf = ({ slopes, through }: NonNullable<Standing['roof']>): Face[] => {
    const drawn = ({ points, colour }: Slope) => {
      const p = points.map(({ at, z }) => ({ m: turn(project(at)), z }));
      const page = p.map(({ m, z }) => onPage(m, z));
      // Turned from the viewer. The page's y runs down, which swaps the direction.
      if (signedAreaM(page) >= -1e-6) return [];
      const n = facingOf(p.map(({ m, z }) => [...m, z]));
      const light = Math.min(1, LIGHT.left + (LIGHT.top - LIGHT.left) * Math.max(0, n[2] * 0.9 + n[0] * 0.45));
      return [{ ring: p.map((q) => q.m), core: false, faces: [{ points: page, colour, light }] }];
    };
    const pieces = slopes.flatMap(drawn);
    const cores = through.map((c) => ({ ring: c.ring.map((p) => turn(project(p))), core: true, faces: backToFront(c.slopes.flatMap(drawn)).flatMap((f) => f.faces) }));
    const covers = (a: Metres[], b: Metres[]) => a.some((p) => insideRing(p, b)) || b.some((p) => insideRing(p, a));
    // A core comes up through the slope it stands in, so it goes over that one.
    return backToFront([...pieces, ...cores], (a, b) => (a.core !== b.core && covers(a.ring, b.ring) ? a.core : inFront(a.ring, b.ring))).flatMap((f) => f.faces);
  };
  const facesOf = (solids: Solid[]): Face[] => {
    const floors = new Map<number, { walls: (Face & { away: number })[]; tops: Face[] }>();
    for (const s of solids) {
      const open = s.ring.map((p) => turn(project(p)));
      const ring = signedAreaM(open) < 0 ? open.reverse() : open;
      const level = Math.round(s.base * 100);
      const floor = floors.get(level) ?? { walls: [], tops: [] };
      floors.set(level, floor);
      wallsIn(ring).forEach(([a, b]) => {
        // Counter-clockwise, so a wall that runs to the right faces the viewer.
        if (b[0] - a[0] <= 1e-6) return;
        const foot = ground ? [...along(a, b), b].map((m) => ({ m, z: Math.max(s.base, groundAt(m)) })) : [];
        if (foot.length && foot.every(({ z }) => z >= s.height)) return;
        // Where the ground is higher than the wall, the wall closes up along the ground.
        const seen = foot.some(({ z }) => z > s.base) ? foot : [a, b].map((m) => ({ m, z: s.base }));
        const points = [...seen.map(({ m, z }) => onPage(m, z)), ...[...seen].reverse().map(({ m, z }) => onPage(m, Math.max(z, s.height)))];
        floor.walls.push({ points, colour: s.colour, light: b[1] > a[1] ? LIGHT.right : LIGHT.left, away: (a[1] + b[1]) / 2 });
      });
      // Where the ground is higher than the top of a floor, the ground is what shows.
      const rim = ground ? allAlong(ring).map((m) => ({ m, z: Math.max(s.height, groundAt(m)) })) : [];
      floor.tops.push({ points: rim.some(({ z }) => z > s.height) ? rim.map(({ m, z }) => onPage(m, z)) : ring.map((p) => onPage(p, s.height)), colour: s.colour, light: LIGHT.top });
    }
    // Within a building, nothing lower hides anything higher, and nothing on a floor hides that floor's roofs.
    return [...floors].sort(([a], [b]) => a - b).flatMap(([, f]) => [...f.walls.sort((a, b) => b.away - a.away).map(({ away: _away, ...face }) => face), ...f.tops]);
  };
  const placed = buildings.map((b) => ({ ...b, ring: b.ring.map((p) => turn(project(p))) }));
  const faces = backToFront(placed).flatMap((b) => [...facesOf(b.solids), ...(b.roof ? roofOf(b.roof) : [])]);
  const bounds = outers.map((ring) => ring.map((p) => turn(project(p))));
  const contours = (ground?.contours ?? []).flatMap((c) => bounds.flatMap((ring) => stretchesIn(c.line.map((p) => turn(project([p[0], p[1]]))), ring).map((line) => line.map((m) => onPage(m, c.altitudeM - ground!.datumM)))));
  return { lot: bounds.map((ring) => (ground ? allAlong(ring) : ring).map((m) => onPage(m, groundAt(m)))), contours, faces };
}

/** The box around several drawings, so they can share one scale. */
export function boxOf(drawings: Axo[]): Box {
  const all = drawings.flatMap((d) => [...d.lot.flat(), ...d.faces.flatMap((f) => f.points)]);
  const [xs, ys] = [all.map((p) => p[0]), all.map((p) => p[1])];
  const least = (v: number[]) => v.reduce((a, b) => Math.min(a, b), Infinity);
  const most = (v: number[]) => v.reduce((a, b) => Math.max(a, b), -Infinity);
  return [least(xs), least(ys), most(xs), most(ys)];
}
