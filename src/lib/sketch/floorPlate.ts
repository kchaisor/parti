import type { Position } from '../geo';
import { SKEW_DEG } from './bends';
import type { Block } from './blocks';
import { insideRing, signedAreaM } from './clip';
import { pointSegmentDistance } from './measure';
import { wallsIn } from './openings';
import { localProjector, type Metres } from './projection';
import { shortAt, unfold, type Fold, type Unfolded } from './unfold';

/** A shorter wall than this may point any way. */
const SHORT_WALL_M = 1.5;
const SAME_LINE_M = 0.4;
const ON_WALL_M = 0.05;

/** The building squared up on its own axes and cut into cells along every wall, so floors are easy to reason about. */
export interface FloorPlate {
  xs: number[];
  ys: number[];
  /** Storeys standing on cell [column][row]; 0 is outside the building. */
  storeys: number[][];
  /** The block each cell belongs to, by path, and that block's full storeys, whatever steps back above it. */
  owner: ({ path: string; storeys: number } | null)[][];
  /** The blocks stand on different levels, so nothing runs from one into the next. */
  apart: boolean;
  /** Where wings meet at an angle. The plate has them swung out straight. */
  bends: Fold[];
  /** A shape on the plate with its walls where they were drawn, in metres on the ground. */
  toDrawn(ring: Metres[]): Metres[];
  /** The same, on the map. */
  drawnOnMap(ring: Metres[]): Position[];
  toMap(p: Metres): Position;
  /** The wall as drawn at this point, then `outM` metres out from it. */
  outsideWall(p: Metres, dir: Metres, outM: number): Position;
  fromMap(p: Position): Metres;
  /** Adds the building's turn: degrees clockwise from north for a direction on the plate, at a point on it. */
  facingDeg(dir: Metres, at?: Metres): number;
}

interface Run {
  flat: boolean;
  /** Its y when flat, its x when upright. */
  at: number;
  start: Metres;
  end: Metres;
  /** Every corner along it, as drawn. */
  points: Metres[];
}

const isFlat = ([a, b]: [Metres, Metres]) => Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]);
function isSquare([a, b]: [Metres, Metres]): boolean {
  const [dx, dy] = [Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])];
  return Math.hypot(dx, dy) < SHORT_WALL_M || Math.min(dx, dy) <= Math.tan((SKEW_DEG * Math.PI) / 180) * Math.max(dx, dy);
}

const edgesOf = (ring: Metres[]) => ring.map((p, i): [Metres, Metres] => [p, ring[(i + 1) % ring.length]]);

/** Neighbouring walls that run the same way become one straight wall. */
function wallRuns(ring: Metres[]): Run[] | null {
  const edges = edgesOf(ring);
  if (!edges.every(isSquare)) return null;
  const first = edges.findIndex((e, i) => isFlat(e) !== isFlat(edges[(i + edges.length - 1) % edges.length]));
  if (first < 0) return null;
  const runs: Run[] = [];
  let weight = 0;
  for (let k = 0; k < edges.length; k++) {
    const [a, b] = edges[(first + k) % edges.length];
    const flat = isFlat([a, b]);
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const middle = flat ? (a[1] + b[1]) / 2 : (a[0] + b[0]) / 2;
    const last = runs[runs.length - 1];
    if (last?.flat === flat) {
      last.at = (last.at * weight + middle * length) / (weight + length);
      last.end = b;
      last.points.push(b);
      weight += length;
    } else {
      runs.push({ flat, at: middle, start: a, end: b, points: [a, b] });
      weight = length;
    }
  }
  return runs.length >= 4 ? runs : null;
}

/** Walls sit on a 1 cm grid while planning, so rounding in one browser or another can't change the plan. */
const SNAP_M = 0.01;
const snapped = (v: number) => Math.round(v / SNAP_M) * SNAP_M;
const lengthOf = ([a, b]: [Metres, Metres]) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** A wall between blocks this close to a bend is taken as the seam. */
const BESIDE_BEND_M = 0.5;

/** `blocks` can be tiers. `cutouts` are courtyards and notches. null when walls are curved or slanted. Wings that meet at an angle are only taken when `bent`. */
export function floorPlate(outline: Position[], blocks: Block[], cutouts: Position[][] = [], bent = false): FloorPlate | null {
  const local = localProjector(outline[0]);
  const flatRing = outline.map(local.project);
  const [la, lb] = edgesOf(flatRing).reduce((best, e) => (lengthOf(e) > lengthOf(best) + SNAP_M ? e : best));
  const turn = Math.atan2(lb[1] - la[1], lb[0] - la[0]);
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const spin = ([x, y]: Metres): Metres => [x * cos + y * sin, y * cos - x * sin];
  const unspin = ([x, y]: Metres): Metres => [x * cos - y * sin, x * sin + y * cos];

  const turned = flatRing.map(spin);
  const ring = signedAreaM(turned) < 0 ? [...turned].reverse() : turned;
  const straight = bent ? unfold(flatRing) : null;
  return (straight && plateOf(straight.ring, straight.unfold, straight.fold, straight)) ?? plateOf(ring, spin, unspin);

  function plateOf(ring: Metres[], spin: (p: Metres) => Metres, unspin: (p: Metres) => Metres, straight?: Unfolded): FloorPlate | null {
    const runs = wallRuns(ring);
    if (!runs) return null;
    const bends = straight?.bends ?? [];
    const n = runs.length;
    /** Corner k is where run k starts. */
    const corners = runs.map((r, k): Metres => {
      const before = runs[(k + n - 1) % n];
      return r.flat ? [before.at, r.at] : [r.at, before.at];
    });

    const lines = (flat: boolean) => runs.filter((r) => r.flat === flat).map((r) => snapped(r.at));
    const [xs, ys] = [lines(false), lines(true)];
    for (const b of bends) (b.axis === 0 ? xs : ys).push(snapped(b.at));
    const toPlate = (shape: Position[]) => { const ground = shape.map(local.project); return straight ? straight.unfoldRing(ground) : ground.map(spin); };
    const rings = blocks.map((b) => toPlate(b.ring));
    const open = cutouts.map(toPlate);
    for (const e of rings.flatMap(wallsIn)) {
      const middle: Metres = [(e[0][0] + e[1][0]) / 2, (e[0][1] + e[1][1]) / 2];
      if (edgesOf(ring).some((w) => pointSegmentDistance(middle, w) < ON_WALL_M)) continue;
      if (!isSquare(e)) {
        if (bends.some((b) => e.every((p) => besideBend(b, p)))) continue;
        return null;
      }
      (isFlat(e) ? ys : xs).push(snapped(isFlat(e) ? middle[1] : middle[0]));
    }
    const tidy = (values: number[]) => {
      const kept: number[] = [];
      // Outline walls come first in the list, so a cut close to one lands on it.
      for (const v of values) if (kept.every((k) => Math.abs(k - v) > SAME_LINE_M)) kept.push(v);
      return kept.sort((a, b) => a - b);
    };
    const [gx, gy] = [tidy(xs), tidy(ys)];
    const at = (v: number, list: number[]) => list.reduce((best, k) => (Math.abs(k - v) < Math.abs(best - v) ? k : best));
    const squared = corners.map(([x, y]): Metres => [at(x, gx), at(y, gy)]);
    const topBlock = (p: Metres): Block | null => {
      if (!insideRing(p, squared) || open.some((c) => insideRing(p, c))) return null;
      const over = blocks.filter((_, i) => insideRing(p, rings[i]));
      if (over.length) return over.reduce((a, b) => (b.storeys > a.storeys ? b : a));
      const gap = rings.map((r) => Math.min(...edgesOf(r).map((e) => pointSegmentDistance(p, e))));
      return blocks[gap.indexOf(Math.min(...gap))];
    };
    const top = gx.slice(1).map((x1, i) => gy.slice(1).map((y1, j) => topBlock([(gx[i] + x1) / 2, (gy[j] + y1) / 2])));
    const storeys = top.map((column) => column.map((b) => b?.storeys ?? 0));
    const full = new Map<string, number>();
    for (const b of blocks) full.set(b.path, Math.max(full.get(b.path) ?? 0, b.storeys));
    const owner = top.map((column) => column.map((b) => b && { path: b.path, storeys: full.get(b.path)! }));

    const onWall = (p: Metres): Metres => {
      const near = squared.findIndex((c) => Math.hypot(c[0] - p[0], c[1] - p[1]) < ON_WALL_M);
      if (near >= 0) return runs[near].start;
      const k = squared.findIndex((c, i) => pointSegmentDistance(p, [c, squared[(i + 1) % n]]) < ON_WALL_M);
      if (k < 0) return p;
      const { flat, points } = runs[k];
      const [u, v] = flat ? [0, 1] : [1, 0];
      const leg = bends.length ? points.findIndex((q, i) => i > 0 && (p[u] - q[u]) * (p[u] - points[i - 1][u]) <= 0) : -1;
      const [start, end] = leg > 0 ? [points[leg - 1], points[leg]] : [runs[k].start, runs[k].end];
      const share = Math.max(0, Math.min(1, (p[u] - start[u]) / (end[u] - start[u] || 1)));
      const off = start[v] + share * (end[v] - start[v]);
      return flat ? [p[0], off] : [off, p[1]];
    };
    // The grid can sit a few millimetres off a bend, and shapes on the bend have to land on its seam.
    const onBend = (p: Metres): Metres => {
      const b = bends.find((f) => Math.abs(p[f.axis] - f.at) < ON_WALL_M);
      return b ? (b.axis === 0 ? [b.at, p[1]] : [p[0], b.at]) : p;
    };
    const toDrawn = (shape: Metres[]) => (straight ? straight.foldRing(shape.map((p) => onBend(onWall(p)))) : shape.map((p) => unspin(onWall(p))));
    const turnedAt = (dir: Metres, p?: Metres): Metres => {
      const by = straight && p ? straight.turnAt(p) : turn;
      return [dir[0] * Math.cos(by) - dir[1] * Math.sin(by), dir[0] * Math.sin(by) + dir[1] * Math.cos(by)];
    };
    return {
      xs: gx,
      ys: gy,
      storeys,
      owner,
      apart: blocks.some((b) => b.apart),
      bends,
      toDrawn,
      drawnOnMap: (shape) => toDrawn(shape).map(local.unproject),
      toMap: (p) => local.unproject(unspin(p)),
      outsideWall: (p, dir, outM) => {
        const [x, y] = unspin(onBend(onWall(p)));
        const [dx, dy] = turnedAt(dir, p);
        return local.unproject([x + dx * outM, y + dy * outM]);
      },
      fromMap: (p) => spin(local.project(p)),
      facingDeg: (dir, p) => {
        const [e, north] = turnedAt(dir, p);
        return ((Math.atan2(e, north) * 180) / Math.PI + 360) % 360;
      },
    };
  }
}

const besideBend = (b: Fold, p: Metres) => {
  const [off, c] = [p[b.axis] - b.at, p[1 - b.axis]];
  return Math.abs(off) <= Math.abs(shortAt(off < 0 ? b.short.before : b.short.after, c)) + BESIDE_BEND_M;
};

/** Storeys standing at a point on the squared-up plate; 0 outside. */
export function storeysAt({ xs, ys, storeys }: FloorPlate, [x, y]: Metres): number {
  const cell = (list: number[], v: number) => list.findIndex((from, k) => k < list.length - 1 && v >= from && v < list[k + 1]);
  return storeys[cell(xs, x)]?.[cell(ys, y)] ?? 0;
}
