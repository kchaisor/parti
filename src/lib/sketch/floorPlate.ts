import type { Position } from '../geo';
import type { Block } from './blocks';
import { insideRing, signedAreaM } from './clip';
import { pointSegmentDistance } from './measure';
import { wallsIn } from './openings';
import { localProjector, type Metres } from './projection';

/** Walls may lean this far off square and still be laid out. */
const SKEW_DEG = 12;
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
  /** Takes a point on a squared-up wall back to the wall as drawn. Other points stay. */
  toDrawn(p: Metres): Metres;
  toMap(p: Metres): Position;
  fromMap(p: Position): Metres;
  /** Adds the building's turn: degrees clockwise from north for a direction on the plate. */
  facingDeg(dir: Metres): number;
}

interface Run {
  flat: boolean;
  /** Its y when flat, its x when upright. */
  at: number;
  start: Metres;
  end: Metres;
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
      weight += length;
    } else {
      runs.push({ flat, at: middle, start: a, end: b });
      weight = length;
    }
  }
  return runs.length >= 4 ? runs : null;
}

/** Walls sit on a 1 cm grid while planning, so rounding in one browser or another can't change the plan. */
const SNAP_M = 0.01;
const snapped = (v: number) => Math.round(v / SNAP_M) * SNAP_M;
const lengthOf = ([a, b]: [Metres, Metres]) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** `blocks` can be tiers. `cutouts` are courtyards and notches. null when walls are curved or clearly angled. */
export function floorPlate(outline: Position[], blocks: Block[], cutouts: Position[][] = []): FloorPlate | null {
  const local = localProjector(outline[0]);
  const flatRing = outline.map(local.project);
  const [la, lb] = edgesOf(flatRing).reduce((best, e) => (lengthOf(e) > lengthOf(best) + SNAP_M ? e : best));
  const turn = Math.atan2(lb[1] - la[1], lb[0] - la[0]);
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const spin = ([x, y]: Metres): Metres => [x * cos + y * sin, y * cos - x * sin];
  const unspin = ([x, y]: Metres): Metres => [x * cos - y * sin, x * sin + y * cos];

  const turned = flatRing.map(spin);
  const ring = signedAreaM(turned) < 0 ? [...turned].reverse() : turned;
  const runs = wallRuns(ring);
  if (!runs) return null;
  const n = runs.length;
  /** Corner k is where run k starts. */
  const corners = runs.map((r, k): Metres => {
    const before = runs[(k + n - 1) % n];
    return r.flat ? [before.at, r.at] : [r.at, before.at];
  });

  const lines = (flat: boolean) => runs.filter((r) => r.flat === flat).map((r) => snapped(r.at));
  const [xs, ys] = [lines(false), lines(true)];
  const rings = blocks.map((b) => b.ring.map((p) => spin(local.project(p))));
  const open = cutouts.map((c) => c.map((p) => spin(local.project(p))));
  for (const e of rings.flatMap(wallsIn)) {
    const middle: Metres = [(e[0][0] + e[1][0]) / 2, (e[0][1] + e[1][1]) / 2];
    if (edgesOf(ring).some((w) => pointSegmentDistance(middle, w) < ON_WALL_M)) continue;
    if (!isSquare(e)) return null;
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

  const toDrawn = (p: Metres): Metres => {
    const near = squared.findIndex((c) => Math.hypot(c[0] - p[0], c[1] - p[1]) < ON_WALL_M);
    if (near >= 0) return runs[near].start;
    const k = squared.findIndex((c, i) => pointSegmentDistance(p, [c, squared[(i + 1) % n]]) < ON_WALL_M);
    if (k < 0) return p;
    const { flat, start, end } = runs[k];
    const [u, v] = flat ? [0, 1] : [1, 0];
    const share = Math.max(0, Math.min(1, (p[u] - start[u]) / (end[u] - start[u] || 1)));
    const off = start[v] + share * (end[v] - start[v]);
    return flat ? [p[0], off] : [off, p[1]];
  };
  return {
    xs: gx,
    ys: gy,
    storeys,
    owner,
    apart: blocks.some((b) => b.apart),
    toDrawn,
    toMap: (p) => local.unproject(unspin(p)),
    fromMap: (p) => spin(local.project(p)),
    facingDeg: (dir) => {
      const [e, north] = unspin(dir);
      return ((Math.atan2(e, north) * 180) / Math.PI + 360) % 360;
    },
  };
}

/** Storeys standing at a point on the squared-up plate; 0 outside. */
export function storeysAt({ xs, ys, storeys }: FloorPlate, [x, y]: Metres): number {
  const cell = (list: number[], v: number) => list.findIndex((from, k) => k < list.length - 1 && v >= from && v < list[k + 1]);
  return storeys[cell(xs, x)]?.[cell(ys, y)] ?? 0;
}
