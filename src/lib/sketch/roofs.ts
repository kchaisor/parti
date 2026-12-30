import type { Position } from '../geo';
import { insideRing, signedAreaM, triangulate } from './clip';
import { floorPlate } from './floorPlate';
import { pointSegmentDistance } from './measure';
import { loopsIn, wallsIn } from './openings';
import { plateDepthM } from './plateDepth';
import { localProjector, type Metres } from './projection';

export const ROOF_FORMS = ['flat', 'skillion', 'gable', 'hip', 'sawtooth', 'faceted'] as const;
export type RoofForm = (typeof ROOF_FORMS)[number];
export type PitchedForm = Exclude<RoofForm, 'flat'>;

/** The roof of a building, or of one block of it. */
export interface RoofRule {
  /** Path of a block, and of any it is later split into. Left out, the whole building. */
  block?: string;
  form: RoofForm;
  pitchDeg: number;
  /** The way the roof climbs, in degrees from north. Left out, each block follows its own shape. */
  facingDeg?: number;
}

/** Guesses, to be edited. */
export const USUAL_PITCH_DEG: Record<RoofForm, number> = { flat: 0, skillion: 8, gable: 25, hip: 25, sawtooth: 20, faceted: 20 };
export const MIN_PITCH_DEG = 2;
export const MAX_PITCH_DEG = 60;
export const validPitch = (deg: number) => Number.isFinite(deg) && deg >= MIN_PITCH_DEG && deg <= MAX_PITCH_DEG;

const FLAT: RoofRule = { form: 'flat', pitchDeg: 0 };

/** Flat where nobody has said otherwise. The narrowest block that covers this one wins. */
export function roofRuleAt(roofs: readonly RoofRule[] | undefined, block = ''): RoofRule {
  return (roofs ?? []).filter((r) => block.startsWith(r.block ?? '')).reduce((best, r) => ((r.block ?? '').length >= (best.block ?? '').length ? r : best), FLAT);
}

/** Sets the roof of a block, or of everything, replacing what was said about any part of it. */
export function withRoof(roofs: readonly RoofRule[] | undefined, { block, ...rule }: RoofRule): RoofRule[] {
  const rest = (roofs ?? []).filter((r) => !(r.block ?? '').startsWith(block ?? ''));
  const now = roofRuleAt(rest, block);
  if (rule.form === now.form && (rule.form === 'flat' || (rule.pitchDeg === now.pitchDeg && rule.facingDeg === now.facingDeg))) return rest;
  return [...rest, { ...rule, ...(block ? { block } : {}) }];
}

/** Heights are in metres above the top floor. */
export type RoofPoint = { at: Position; up: number };
export interface RoofShape {
  /** Flat, convex pieces that cover the outline once, counter-clockwise from above. */
  faces: RoofPoint[][];
  /** The upright parts: gable ends, high sides and the glass of a sawtooth. */
  walls: RoofPoint[][];
  /** Ridges, valleys, folds and edges. */
  lines: [RoofPoint, RoofPoint][];
  riseM: number;
  /** The highest wall on the outline. */
  wallM: number;
}

export const NO_HIP = 'A hip roof needs square walls, or an outline with no inward corners. This part is drawn flat.';

/** Guesses. */
const TOOTH_M = 6;
const FACET_M = 9;
const EPS = 1e-6;
const NEAR_M = 0.01;
/** Walls this close to the longest are as long, so rounding never swaps them. */
const SAME_LENGTH_M = 0.05;

/** Height is a·x + b·y + c. */
type Plane = [a: number, b: number, c: number];
interface Face {
  ring: Metres[];
  plane: Plane;
}
const heightAt = ([a, b, c]: Plane, [x, y]: Metres) => a * x + b * y + c;
const dot = (p: Metres, q: Metres) => p[0] * q[0] + p[1] * q[1];
const minus = (p: Metres, q: Metres): Metres => [p[0] - q[0], p[1] - q[1]];
const lerp = (p: Metres, q: Metres, t: number): Metres => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
const edgesOf = (ring: Metres[]) => ring.map((p, i): [Metres, Metres] => [p, ring[(i + 1) % ring.length]]);
const left = ([x, y]: Metres): Metres => [-y, x];
const spread = (values: number[]) => [Math.min(...values), Math.max(...values)] as const;

/** The part of a convex piece where the plane is not above zero. */
export function below(ring: Metres[], plane: Plane): Metres[] {
  const cut = edgesOf(ring).flatMap(([p, q]): Metres[] => {
    const [h, k] = [heightAt(plane, p), heightAt(plane, q)];
    const cross = (h > EPS && k < -EPS) || (h < -EPS && k > EPS) ? [lerp(p, q, h / (h - k))] : [];
    return h <= EPS ? [p, ...cross] : cross;
  });
  return cut.length >= 3 && Math.abs(signedAreaM(cut)) > 1e-4 ? cut : [];
}
const less = (p: Plane, q: Plane): Plane => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const slopeless = (p: Plane) => Math.hypot(p[0], p[1]) < 1e-9;

const isConvex = (ring: Metres[]) =>
  ring.every((p, i) => {
    const [q, r] = [ring[(i + 1) % ring.length], ring[(i + 2) % ring.length]];
    const [d, e] = [minus(q, p), minus(r, q)];
    return d[0] * e[1] - d[1] * e[0] > -1e-6 * Math.hypot(...d) * Math.hypot(...e);
  });

/** The outline as few convex pieces: triangles, joined back up where that stays convex. */
export function convexPieces(ring: Metres[]): Metres[][] {
  if (isConvex(ring)) return [ring];
  const pieces = triangulate(ring) ?? [];
  const same = (p: Metres, q: Metres) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6;
  for (let i = 0; i < pieces.length; i++)
    for (let j = i + 1; j < pieces.length; j++) {
      const [a, b] = [pieces[i], pieces[j]];
      const at = edgesOf(a).flatMap(([p, q], k) => edgesOf(b).flatMap(([r, s], l) => (same(p, s) && same(q, r) ? [[k, l]] : [])))[0];
      if (!at) continue;
      const turned = (list: Metres[], from: number) => [...list.slice(from), ...list.slice(0, from)];
      // a from the end of the shared wall round to its start, then b without the two shared corners.
      const joined = [...turned(a, (at[0] + 1) % a.length), ...turned(b, (at[1] + 2) % b.length).slice(0, b.length - 2)];
      if (!isConvex(joined)) continue;
      pieces[i] = joined;
      pieces.splice(j, 1);
      j = i;
    }
  return pieces;
}

/** Roofs over several rectangles, or one outline. Each is the lowest of its planes, and the highest roof shows. */
function highestOf(pieces: Metres[][], roofs: Plane[][]): Face[] {
  return roofs.flatMap((own, g) =>
    own.flatMap((plane, k) => {
      let parts = pieces;
      own.forEach((q, m) => {
        const d = less(plane, q);
        if (m === k) return;
        // Of two planes that match, the first counts.
        if (slopeless(d)) parts = d[2] < -EPS || (d[2] <= EPS && k < m) ? parts : [];
        else parts = parts.flatMap((p) => [below(p, d)].filter((r) => r.length));
      });
      roofs.forEach((other, h) => {
        if (h === g || !parts.length) return;
        const kept: Metres[][] = [];
        // Another roof is lower wherever any one of its planes is. What is left after them all is hidden by it.
        for (const q of other) {
          const d = less(q, plane);
          if (slopeless(d)) {
            if (d[2] < -EPS || (d[2] <= EPS && g < h)) {
              kept.push(...parts);
              parts = [];
            }
            continue;
          }
          const flipped: Plane = [-d[0], -d[1], -d[2]];
          kept.push(...parts.flatMap((p) => [below(p, d)].filter((r) => r.length)));
          parts = parts.flatMap((p) => [below(p, flipped)].filter((r) => r.length));
        }
        parts = kept;
      });
      return parts.map((ring): Face => ({ ring, plane }));
    }),
  );
}

type Box = { x0: number; x1: number; y0: number; y1: number };

/** The largest rectangles that fit in a square-cornered outline, which overlap where wings meet. */
function rectangles(xs: number[], ys: number[], filled: boolean[][]): Box[] {
  const full = (i0: number, i1: number, j0: number, j1: number) => {
    for (let i = i0; i < i1; i++) for (let j = j0; j < j1; j++) if (!filled[i]?.[j]) return false;
    return true;
  };
  const out: Box[] = [];
  for (let i0 = 0; i0 < xs.length - 1; i0++)
    for (let i1 = i0 + 1; i1 < xs.length; i1++)
      for (let j0 = 0; j0 < ys.length - 1; j0++)
        for (let j1 = j0 + 1; j1 < ys.length; j1++) {
          if (!full(i0, i1, j0, j1)) continue;
          if (full(i0 - 1, i1, j0, j1) || full(i0, i1 + 1, j0, j1) || full(i0, i1, j0 - 1, j1) || full(i0, i1, j0, j1 + 1)) continue;
          out.push({ x0: xs[i0], x1: xs[i1], y0: ys[j0], y1: ys[j1] });
        }
  return out;
}

export function planeThrough([p, q, r]: Metres[], [h, k, l]: number[]): Plane {
  const [d, e] = [minus(q, p), minus(r, p)];
  const det = d[0] * e[1] - d[1] * e[0];
  const a = ((k - h) * e[1] - (l - h) * d[1]) / det;
  const b = ((l - h) * d[0] - (k - h) * e[0]) / det;
  return [a, b, h - a * p[0] - b * p[1]];
}

export const clipTo = (pieces: Metres[][], window: Metres[]): Metres[][] =>
  pieces.flatMap((piece) => {
    const cut = edgesOf(window).reduce<Metres[]>((part, [p, q]) => {
      const [nx, ny] = left(minus(q, p));
      return part.length ? below(part, [-nx, -ny, nx * p[0] + ny * p[1]]) : part;
    }, piece);
    return cut.length ? [cut] : [];
  });

/** A stair or lift that reaches `topM` above the top floor. */
export interface Hidden {
  ring: Position[];
  topM: number;
}
/** Kept between a stair or lift and the roof over it, up and to the sides. */
const COVER_M = 0.2;
const BESIDE_M = 0.8;
/** Fold lines closer than this would make slivers. */
const MIN_FACET_M = 2.5;
/** How much higher than the cover the peaks go, so the top is folded too. */
const peakM = (steep: number) => 3 * steep;
const steepOf = (rule: RoofRule) => Math.tan((rule.pitchDeg * Math.PI) / 180);
/** The most a faceted roof rises to hide something this high. */
export const hidingRiseM = (rule: RoofRule, topM: number) => topM + COVER_M + peakM(steepOf(rule));

/** Where the folds cross the building: about evenly, with one on each side of a core. */
function foldLines([u0, u1]: readonly [number, number], cores: Metres[][]): number[] {
  const spans: [number, number][] = [];
  for (const [a, b] of cores.map((c) => spread(c.map((p) => p[0]))).sort((p, q) => p[0] - q[0])) {
    const [from, to] = [a - BESIDE_M < u0 + MIN_FACET_M ? u0 : a - BESIDE_M, b + BESIDE_M > u1 - MIN_FACET_M ? u1 : b + BESIDE_M];
    const last = spans[spans.length - 1];
    if (last && from < last[1] + MIN_FACET_M) last[1] = Math.max(last[1], to);
    else spans.push([from, to]);
  }
  const lines = [u0];
  for (const to of [...spans.flat(), u1]) {
    const from = lines[lines.length - 1];
    if (to - from < NEAR_M) continue;
    const n = Math.max(1, Math.round((to - from) / FACET_M));
    for (let i = 1; i <= n; i++) lines.push(from + ((to - from) * i) / n);
  }
  return lines;
}

/** Folded planes: the sides and a wandering ridge rise and fall in turn along the building, and rise over any stairs and lifts. */
function folds(pieces: Metres[][], along: readonly [number, number], [v0, v1]: readonly [number, number], rise: number, cores: { ring: Metres[]; topM: number }[], peak: number): Face[] {
  const under = cores.filter((c) => clipTo(pieces, c.ring).length);
  const rows = foldLines(along, under.map((c) => c.ring)).map((u, i) => {
    const odd = i % 2;
    return [
      { p: [u, v0] as Metres, h: (odd ? 0.55 : 0) * rise, extra: odd ? 0.4 : 0 },
      { p: [u, v0 + (v1 - v0) * (odd ? 0.62 : 0.36)] as Metres, h: (odd ? 1 : 0.7) * rise, extra: odd ? 1 : 0.5 },
      { p: [u, v1] as Metres, h: (odd ? 0 : 0.45) * rise, extra: odd ? 0 : 0.4 },
    ];
  });
  const facets = rows.slice(1).flatMap((b, i) =>
    [0, 1].flatMap((j) => {
      const corners = [rows[i][j], b[j], b[j + 1], rows[i][j + 1]];
      return ((i + j) % 2 ? [[0, 1, 2], [0, 2, 3]] : [[0, 1, 3], [1, 2, 3]]).map((three) => three.map((k) => corners[k]));
    }),
  );
  // A facet is over a core all the way across once each of its corners is.
  const lifted = new Map<(typeof facets)[number][number], number>();
  for (const { ring, topM } of under)
    for (const facet of facets) if (clipTo([ring], facet.map((c) => c.p)).length) for (const c of facet) lifted.set(c, Math.max(lifted.get(c) ?? 0, topM + COVER_M + c.extra * peak));
  return facets.flatMap((facet) => {
    const ring = facet.map((c) => c.p);
    const plane = planeThrough(ring, facet.map((c) => Math.max(c.h, lifted.get(c) ?? 0)));
    return clipTo(pieces, ring).map((r) => ({ ring: r, plane }));
  });
}

const bearing = ([x, y]: Metres) => ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
const apart = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

interface Frame {
  ring: Metres[];
  toMap: (p: Metres) => Position;
  /** The four ways the longest wall and its square run. */
  ways: Metres[];
  size: (way: Metres) => readonly [number, number];
}

function frameOf(outline: Position[]): Frame {
  const { project, unproject } = localProjector(outline[0]);
  const drawn = outline.map(project);
  const ring = signedAreaM(drawn) < 0 ? [...drawn].reverse() : drawn;
  const long = longest(ring);
  const ways: Metres[] = [long, left(long), [-long[0], -long[1]], [long[1], -long[0]]];
  return { ring, toMap: unproject, ways, size: (way) => spread(ring.map((p) => dot(p, way))) };
}

/** Along the first of the longest walls. */
function longest(ring: Metres[]): Metres {
  let best: Metres = [1, 0];
  let most = 0;
  for (const [p, q] of wallsIn(ring)) {
    const m = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (m > most + SAME_LENGTH_M) [best, most] = [[(q[0] - p[0]) / m, (q[1] - p[1]) / m], m];
  }
  return best;
}

/** Off the walls' own lines, so two opposite ways are never equally near to it. */
const ASKEW_DEG = 20;

/** The way this block's roof climbs. `drawn` is the building's whole outline, so every block leans the same way. */
export function climbDeg(outline: Position[], rule: RoofRule, drawn: Position[]): number {
  return bearing(climbOf(frameOf(outline), rule, drawn));
}

function climbOf({ ways, size }: Frame, { form, facingDeg }: RoofRule, drawn: Position[]): Metres {
  const nearest = (to: number, from: Metres[]) => from.reduce((a, b) => (apart(bearing(b), to) < apart(bearing(a), to) - 1e-6 ? b : a));
  if (facingDeg !== undefined) return nearest(facingDeg, ways);
  const width = (way: Metres) => size(way)[1] - size(way)[0];
  // Folds and teeth repeat along the building. The others climb across it.
  const along = form === 'sawtooth' || form === 'faceted';
  const wide = width(ways[0]) >= width(ways[1]) - SAME_LENGTH_M;
  const [a, b] = wide === along ? [ways[0], ways[2]] : [ways[1], ways[3]];
  const { project } = localProjector(drawn[0]);
  return nearest(bearing(longest(drawn.map(project))) + ASKEW_DEG, [a, b]);
}

function facesOf(frame: Frame, outline: Position[], rule: RoofRule, drawn: Position[], cores: Hidden[]): Face[] | null {
  const { ring, size } = frame;
  const pieces = convexPieces(ring);
  const steep = steepOf(rule);
  const climb = climbOf(frame, rule, drawn);
  const across = left(climb);
  const [u0, u1] = size(climb);
  /** Climbs from the line `at` metres along `way`. */
  const slope = (way: Metres, at: number): Plane => [way[0] * steep, way[1] * steep, -at * steep];
  const back = (way: Metres): Metres => [-way[0], -way[1]];
  const wings = () => {
    const [outer, ...courtyards] = loopsIn(outline);
    const plate = floorPlate(outer, [{ path: '', ring: outline, storeys: 1 }], courtyards);
    if (!plate) return null;
    const { project } = localProjector(outline[0]);
    const zero = project(plate.toMap([0, 0]));
    const [x, y] = ([[1, 0], [0, 1]] as Metres[]).map((p) => minus(project(plate.toMap(p)), zero));
    return { x, y, zero, boxes: rectangles(plate.xs, plate.ys, plate.storeys.map((column) => column.map((n) => n > 0))) };
  };
  switch (rule.form) {
    case 'flat':
      return null;
    case 'skillion':
      return pieces.map((p) => ({ ring: p, plane: slope(climb, u0) }));
    case 'sawtooth': {
      const n = Math.max(2, Math.round((u1 - u0) / TOOTH_M));
      const w = (u1 - u0) / n;
      return Array.from({ length: n }, (_, i) => u0 + i * w).flatMap((from) =>
        pieces.flatMap((p): Face[] => {
          const part = below(p, [-climb[0], -climb[1], from]);
          const tooth = part.length ? below(part, [climb[0], climb[1], -from - w]) : [];
          return tooth.length ? [{ ring: tooth, plane: slope(climb, from) }] : [];
        }),
      );
    }
    case 'faceted': {
      const [v0, v1] = size(across);
      // Worked out along the building, then turned back.
      const into = (p: Metres): Metres => [dot(p, climb), dot(p, across)];
      const out = (p: Metres): Metres => [p[0] * climb[0] + p[1] * across[0], p[0] * climb[1] + p[1] * across[1]];
      const { project } = localProjector(outline[0]);
      const hidden = cores.map(({ ring: core, topM }) => {
        const turned = core.map((p) => into(project(p)));
        return { ring: signedAreaM(turned) < 0 ? turned.reverse() : turned, topM };
      });
      return folds(pieces.map((p) => p.map(into)), [u0, u1], [v0, v1], (steep * Math.min(v1 - v0, plateDepthM(ring))) / 2, hidden, peakM(steep)).map(({ ring: r, plane: [a, b, c] }) => ({ ring: r.map(out), plane: [a * climb[0] + b * across[0], a * climb[1] + b * across[1], c] }));
    }
    case 'gable':
    case 'hip': {
      const w = wings();
      if (!w) {
        if (rule.form === 'gable') return highestOf(pieces, [[slope(climb, u0), slope(back(climb), -u1)]]);
        if (!isConvex(ring)) return null;
        return highestOf([ring], [edgesOf(ring).filter(([p, q]) => Math.hypot(q[0] - p[0], q[1] - p[1]) > NEAR_M).map(([p, q]) => {
          const d = minus(q, p);
          const m = Math.hypot(...d);
          const way = left([d[0] / m, d[1] / m]);
          return slope(way, dot(way, p));
        })]);
      }
      const sides = (way: Metres, from: number, to: number) => {
        const off = dot(way, w.zero);
        return [slope(way, from + off), slope(back(way), -to - off)];
      };
      const alongX = Math.abs(dot(climb, w.x)) > 0.7;
      return highestOf(
        pieces,
        w.boxes.map(({ x0, x1, y0, y1 }) => {
          if (rule.form === 'hip') return [...sides(w.x, x0, x1), ...sides(w.y, y0, y1)];
          // Each wing has its ridge along its own length, unless the person has turned it.
          const acrossX = rule.facingDeg === undefined ? x1 - x0 < y1 - y0 - SAME_LENGTH_M || (Math.abs(x1 - x0 - (y1 - y0)) <= SAME_LENGTH_M && alongX) : alongX;
          return acrossX ? sides(w.x, x0, x1) : sides(w.y, y0, y1);
        }),
      );
    }
  }
}

/** Square to a flat shape and a unit long, away from the side its corners run anticlockwise on. Corners may coincide or line up. */
export function facingOf(points: readonly (readonly number[])[]): [number, number, number] {
  const n = [0, 0, 0];
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    for (const k of [0, 1, 2]) n[k] += (p[(k + 1) % 3] - q[(k + 1) % 3]) * (p[(k + 2) % 3] + q[(k + 2) % 3]);
  });
  const m = Math.hypot(...n) || 1;
  return [n[0] / m, n[1] / m, n[2] / m];
}

/** The pitched roof over an outline, or null where it is flat or the form can't cover this shape. `drawn` is the building's whole outline. A faceted roof folds up over the cores, and the others let them through. */
export function roofShape(outline: Position[], rule: RoofRule, drawn: Position[] = outline, cores: Hidden[] = []): RoofShape | null {
  const frame = frameOf(outline);
  const faces = facesOf(frame, outline, rule, drawn, cores);
  if (!faces?.length) return null;
  const up = (f: Face, p: Metres) => Math.max(0, heightAt(f.plane, p));
  const point = (f: Face, p: Metres): RoofPoint => ({ at: frame.toMap(p), up: up(f, p) });
  const walls: RoofPoint[][] = [];
  const lines: [RoofPoint, RoofPoint][] = [];
  let wallM = 0;
  const corners = faces.flatMap((f) => f.ring);
  faces.forEach((f, i) => {
    for (const [p, q] of edgesOf(f.ring)) {
      const d = minus(q, p);
      const m = Math.hypot(...d);
      if (m < NEAR_M) continue;
      // Other faces can start part way along an edge.
      const stops = corners.filter((c) => pointSegmentDistance(c, [p, q]) < 1e-4).map((c) => dot(minus(c, p), d) / (m * m));
      const ts = [0, ...stops.sort((a, b) => a - b), 1].filter((t, k, all) => k === 0 || (t - all[k - 1]) * m > NEAR_M);
      for (let k = 0; k + 1 < ts.length; k++) {
        const [a, b] = [lerp(p, q, ts[k]), lerp(p, q, k + 2 === ts.length ? 1 : ts[k + 1])];
        const mid = lerp(a, b, 0.5);
        const beyond: Metres = [mid[0] + (d[1] / m) * NEAR_M, mid[1] - (d[0] / m) * NEAR_M];
        const j = faces.findIndex((o, n) => n !== i && insideRing(beyond, o.ring));
        const next = faces[j];
        const floor = (c: Metres): RoofPoint => (next ? point(next, c) : { at: frame.toMap(c), up: 0 });
        const drop = up(f, mid) - floor(mid).up;
        if (drop > NEAR_M) {
          walls.push([floor(a), floor(b), point(f, b), point(f, a)]);
          lines.push([floor(a), floor(b)]);
        }
        if (!next) wallM = Math.max(wallM, up(f, a), up(f, b));
        const folded = next && Math.hypot(f.plane[0] - next.plane[0], f.plane[1] - next.plane[1]) > 1e-4;
        if (!next || drop > NEAR_M || (folded && i < j && Math.abs(drop) <= NEAR_M)) lines.push([point(f, a), point(f, b)]);
      }
    }
  });
  return { faces: faces.map((f) => f.ring.map((p) => point(f, p))), walls, lines, wallM, riseM: Math.max(...faces.flatMap((f) => f.ring.map((p) => up(f, p)))) };
}

/** The roof of each tier, in order. Only the top of a block takes its form: the terraces below stay flat. */
export function roofsOver<T extends { path: string; ring: Position[]; storeys: number }>(tiers: T[], roofs: readonly RoofRule[] | undefined, drawn: Position[]): (RoofShape | null)[] {
  if (!roofs?.length) return tiers.map(() => null);
  return tiers.map((t) => {
    const rule = roofRuleAt(roofs, t.path);
    return rule.form === 'flat' || tiers.some((o) => o.path === t.path && o.storeys > t.storeys) ? null : roofShape(t.ring, rule, drawn);
  });
}
