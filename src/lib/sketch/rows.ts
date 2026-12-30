import { CROSS_VENTILATION, HOME_SIZES, LIFT, MIN_HOME_DEPTH_M, PROGRAMS, STAIR, TYPICAL_HOME_M2, type FloorUse, type HomeKind, type HomeSize, type PremisesKind, type Program, type UnitSize } from './apartmentRules';
import { EPS, acrossOf, alongOf, corridorRect, overlap, pointOf, rectOf, type Axis, type Corridor, type Rect } from './corridors';
import type { FloorPlate } from './floorPlate';
import type { Metres } from './projection';
import { lossBetween, shortAt } from './unfold';

export type UnitKind = HomeKind | PremisesKind;

export const SLICE_M = 0.5;
/** A bedroom fits behind a stair from this depth. */
export const MIN_ROOM_M = 3;
export const MIN_DOOR_WALL_M = 1.2;
/** A home that wraps round a stair keeps at least this much of the corridor, so it is more than a passage at the front. */
const MIN_WRAP_DOOR_M = 3;
/** A home can be this much deeper than its window reaches, for a longer entry and store. Any deeper and it gets a hall instead. */
const DEEP_ENTRY_M = 1.5;
/** Width of the hall that takes a home from the corridor to its rooms when the floor between is too dark for them. */
const HALL_M = 1.5;
/** An outside wall at the end of a row gives light to rooms along it from this width. */
const MIN_END_WINDOW_M = 3.5;
export const SAME_SPOT_M = 0.02;
/** A home on the inside of a bend keeps at least this much outside wall. */
const MIN_FACE_M = 1;
/** How much of a home can sit where it has no window wall in front of it. */
export const MAX_DARK_SHARE = 0.25;
export const MAX_OVERSIZE = 1.6;

/** Weights for choosing between layouts, all in square metres of wasted floor. Working guesses. */
export const COST = { spare: 2.5, oversize: 4, core: 2.5, stair: 80, failedDoor: 2000, northCore: 4, cornerCore: 90, liftWalkPerM: 1.5, wrap: 0.4, window: 8, long: 40, hall: 40, crossed: 8, emptyBlock: 3000, crowded: 80, oneSided: 60, kind: { studio: 40, one: 0, two: 0, three: 4, shop: 0, office: 0, town2: 0, town3: 0 } as Record<UnitKind, number> };

export interface Bay {
  a0: number;
  a1: number;
  /** From the corridor out to the far side. */
  depth: number;
  /** The far side is an outside wall. */
  lit: boolean;
  /** Past the end of the corridor, round a corner. */
  beyond: boolean;
  /** The block it belongs to. */
  block: string;
  /** That block's full storeys. */
  storeys: number;
  /** Floor it takes from other blocks, in square metres. */
  crossed: number;
  /** Length of outside wall at each end, from the corridor out. */
  startWall: number;
  endWall: number;
}
/** The floor on one side of a corridor. */
export interface Strip {
  corridor: number;
  side: 1 | -1;
  bays: Bay[];
  /** Where the row meets one on another wing at an angle. */
  seams?: Seam[];
}
/** The end of a row at a bend: the wall between homes there runs along the seam. */
export interface Seam {
  at: number;
  /** The row lies on this side of it: towards lower or higher numbers. */
  way: 1 | -1;
  /** No other wall between homes can stand this close, because the seam cuts across. */
  clearM: number;
  /** Floor and outside wall the row gains on the outside of the bend, or loses on the inside. */
  moreM2: number;
  moreWallM: number;
  /** The same for the wall along the corridor. */
  moreDoorM: number;
}
export interface Core {
  strip: { axis: Axis; side: 1 | -1; line: number };
  a0: number;
  a1: number;
  depth: number;
  lifts: number;
  /** The person turned it. `flip` puts the lifts at the a0 end, and `along` runs the stair along the corridor. */
  turn?: { flip: boolean; along: boolean };
}
export interface Slice {
  a0: number;
  a1: number;
  /** Where the floor starts: at the corridor, or behind a stair. */
  base: number;
  /** Where a home starts. Further out than the base when the row is too deep. */
  inner: number;
  outer: number;
  lit: boolean;
  door: boolean;
  blocked: boolean;
  /** Blocked, but with floor behind the stair that nobody can reach. */
  shutIn: boolean;
  startWall: number;
  endWall: number;
  /** Homes can't run across the start of this slice: a gap, or the next block. */
  breaks: boolean;
  /** Too close to the inside of a bend for a home to start here. */
  pinched?: boolean;
  /** At a bend: floor and outside wall on top of its own. */
  moreM2?: number;
  moreWallM?: number;
  moreDoorM?: number;
}
/** Slices i to j - 1, held as one home. */
export interface Held {
  i: number;
  j: number;
  kind: HomeKind;
  id: number;
}
/** A stretch of a row to hold as one home. */
export interface Stretch {
  a0: number;
  a1: number;
  id: number;
}
export interface Unit {
  /** Which of the person's kept homes it is. */
  held?: number;
  kind: UnitKind;
  slices: Slice[];
}
export interface Filled {
  units: Unit[];
  spare: Slice[][];
  cost: number;
}

export const lineOf = (k: Corridor, side: 1 | -1) => (side > 0 ? k.c1 : k.c0);
export const sorted = (values: number[]) => values.sort((a, b) => a - b).filter((v, i, all) => i === 0 || v - all[i - 1] > EPS);

/** Shares the floor out between the corridors, one strip to each side of each. When strict, a row stops where the next block starts. */
export function stripsOf(plate: FloorPlate, level: number, corridors: Corridor[], strict: boolean): { strips: Strip[]; left: Rect[] } {
  const xs = sorted([...plate.xs, ...corridors.flatMap((k) => { const r = corridorRect(k); return [r.x0, r.x1]; })]);
  const ys = sorted([...plate.ys, ...corridors.flatMap((k) => { const r = corridorRect(k); return [r.y0, r.y1]; })]);
  const cellRect = (i: number, j: number): Rect => ({ x0: xs[i], x1: xs[i + 1], y0: ys[j], y1: ys[j + 1] });
  const indexIn = (list: number[], v: number) => list.findIndex((_, k) => k < list.length - 1 && v >= list[k] && v < list[k + 1]);
  const storeys = xs.slice(1).map((_, i) => ys.slice(1).map((__, j) => {
    const r = cellRect(i, j);
    const n = plate.storeys[indexIn(plate.xs, (r.x0 + r.x1) / 2)]?.[indexIn(plate.ys, (r.y0 + r.y1) / 2)] ?? 0;
    return n >= level ? n : 0;
  }));
  const taken = storeys.map((column, i) => column.map((_, j) => corridors.some((k) => overlap(corridorRect(k), cellRect(i, j)) > EPS)));
  const cell = (axis: Axis, a: number, c: number): [number, number] => (axis === 0 ? [a, c] : [c, a]);
  const built = ([i, j]: [number, number]) => storeys[i]?.[j] ?? 0;
  const pathAt = ([i, j]: [number, number]) => {
    if (i < 0 || j < 0 || i >= xs.length - 1 || j >= ys.length - 1) return undefined;
    const r = cellRect(i, j);
    return plate.owner[indexIn(plate.xs, (r.x0 + r.x1) / 2)]?.[indexIn(plate.ys, (r.y0 + r.y1) / 2)]?.path;
  };
  /** The block with most of these cells. */
  const ownerOf = (cells: [number, number][]) => {
    const share = new Map<string, { storeys: number; m2: number }>();
    for (const [i, j] of cells) {
      const r = cellRect(i, j);
      const own = plate.owner[indexIn(plate.xs, (r.x0 + r.x1) / 2)]?.[indexIn(plate.ys, (r.y0 + r.y1) / 2)];
      if (own) share.set(own.path, { storeys: own.storeys, m2: (share.get(own.path)?.m2 ?? 0) + (r.x1 - r.x0) * (r.y1 - r.y0) });
    }
    const [block, { storeys: tall }] = [...share].reduce((a, b) => (b[1].m2 > a[1].m2 ? b : a));
    const all = [...share.values()].reduce((sum, s) => sum + s.m2, 0);
    return { block, storeys: tall, crossed: all - share.get(block)!.m2 };
  };

  const strips: Strip[] = [];
  corridors.forEach((k, index) => {
    const along = k.axis === 0 ? xs : ys;
    const across = k.axis === 0 ? ys : xs;
    const [w0, w1] = acrossOf(k.axis, k.wing);
    /** Bends this corridor doesn't run through. */
    const sideways = plate.bends.filter((b) => b.axis !== k.axis).map((b) => b.at);
    const [from, to] = k.axis === 0 ? [k.wing.x0, k.wing.x1] : [k.wing.y0, k.wing.y1];
    for (const side of [1, -1] as const) {
      const bays: Bay[] = [];
      const claims: [number, number][] = [];
      const first = side > 0 ? across.findIndex((v) => Math.abs(v - k.c1) <= EPS) : across.findIndex((v) => Math.abs(v - k.c0) <= EPS) - 1;
      for (let a = 0; a < along.length - 1; a++) {
        const middle = (along[a] + along[a + 1]) / 2;
        if (middle < from || middle > to) continue;
        const beyond = middle < k.a0 || middle > k.a1;
        const run: [number, number][] = [];
        const ownBlock = strict ? pathAt(cell(k.axis, a, first)) : undefined;
        let c = first;
        for (; c >= 0 && c < across.length - 1; c += side) {
          const at = cell(k.axis, a, c);
          if (!built(at) || taken[at[0]][at[1]] || (strict && pathAt(at) !== ownBlock) || (run.length && sideways.some((v) => Math.abs(v - across[side > 0 ? c : c + 1]) < SAME_SPOT_M))) break;
          const mid = (across[c] + across[c + 1]) / 2;
          const outside = mid < w0 || mid > w1;
          if (outside && corridors.some((o) => o !== k && overlap(o.wing, cellRect(at[0], at[1])) > EPS)) break;
          run.push(at);
        }
        if (!run.length) continue;
        const lit = !built(cell(k.axis, a, c));
        if (beyond && !lit) continue;
        const wall = (next: number) => run.reduce((sum, [i, j], n) => sum + (built(cell(k.axis, next, first + n * side)) ? 0 : k.axis === 0 ? ys[j + 1] - ys[j] : xs[i + 1] - xs[i]), 0);
        const depth = run.reduce((sum, [i, j]) => sum + (k.axis === 0 ? ys[j + 1] - ys[j] : xs[i + 1] - xs[i]), 0);
        bays.push({ a0: along[a], a1: along[a + 1], depth, lit, beyond, ...ownerOf(run), startWall: wall(a - 1), endWall: wall(a + 1) });
        claims.push(...run);
      }
      for (const [i, j] of claims) taken[i][j] = true;
      const seams = seamsOf(plate, k, side, bays);
      if (bays.length) strips.push({ corridor: index, side, bays, ...(seams.length ? { seams } : {}) });
    }
  });
  const left = storeys.flatMap((column, i) => column.flatMap((n, j) => (n && !taken[i][j] ? [cellRect(i, j)] : [])));
  return { strips, left };
}

function seamsOf(plate: FloorPlate, k: Corridor, side: 1 | -1, bays: Bay[]): Seam[] {
  const line = lineOf(k, side);
  return plate.bends.filter((b) => b.axis === k.axis && line > b.lo - SAME_SPOT_M && line < b.hi + SAME_SPOT_M).flatMap((b) =>
    ([-1, 1] as const).flatMap((way): Seam[] => {
      const bay = bays.find((o) => Math.abs((way < 0 ? o.a1 : o.a0) - b.at) < SAME_SPOT_M);
      if (!bay) return [];
      const far = line + side * bay.depth;
      const profile = way < 0 ? b.short.before : b.short.after;
      const { mostM, areaM2 } = lossBetween(profile, Math.min(line, far), Math.max(line, far));
      return [{ at: b.at, way, clearM: Math.max(0, mostM), moreM2: -areaM2, moreWallM: bay.lit ? -shortAt(profile, far) : 0, moreDoorM: -shortAt(profile, line) }];
    }),
  );
}

/** A block smaller than this may be too small for a home whatever is done. */
const MIN_BLOCK_M2 = 80;
/** Blocks that stand on this level with no row of homes in them. */
export function emptyBlocks(plate: FloorPlate, level: number, rows: { strip: Strip; homes: boolean }[]): number {
  const areas = new Map<string, number>();
  plate.owner.forEach((column, i) => column.forEach((o, j) => {
    if (o && plate.storeys[i][j] >= level) areas.set(o.path, (areas.get(o.path) ?? 0) + (plate.xs[i + 1] - plate.xs[i]) * (plate.ys[j + 1] - plate.ys[j]));
  }));
  for (const { strip, homes } of rows) if (homes) for (const b of strip.bays) areas.delete(b.block);
  return [...areas.values()].filter((m2) => m2 >= MIN_BLOCK_M2).length;
}

/** Floor a row takes from blocks other than its own. */
export const crossedBy = (s: Strip) => s.bays.reduce((sum, b) => sum + b.crossed, 0);

export const coreRect = (c: Core): Rect => rectOf(c.strip.axis, c.a0, c.a1, ...(c.strip.side > 0 ? [c.strip.line, c.strip.line + c.depth] : [c.strip.line - c.depth, c.strip.line]) as [number, number]);
/** Room a stair takes along the corridor, and out from it. */
export const stairSize = (along: boolean) => (along ? { widthM: STAIR.depthM, depthM: STAIR.widthM } : STAIR);
export const coreWidth = (lifts: number, along = false) => stairSize(along).widthM + lifts * LIFT.widthM;
/** The stair and each lift inside a core. */
export function coreParts({ strip: { axis, side, line }, a0, a1, lifts, turn }: Core): { stair: Rect; lifts: Rect[] } {
  const part = (from: number, widthM: number, depth: number) => {
    const start = turn?.flip ? a1 - from - widthM : a0 + from;
    return rectOf(axis, start, start + widthM, ...((side > 0 ? [line, line + depth] : [line - depth, line]) as [number, number]));
  };
  const { widthM, depthM } = stairSize(!!turn?.along);
  return { stair: part(0, widthM, depthM), lifts: Array.from({ length: lifts }, (_, i) => part(widthM + i * LIFT.widthM, LIFT.widthM, LIFT.depthM)) };
}
/** Its corners from the end with the door, across the flights, then away from the door. The door is at the corridor, at the lift end when the stair runs along it. */
function stairway(core: Core): { corners: Metres[]; doorOn: 'end' | 'side' } {
  const { strip: { axis, side, line }, turn } = core;
  const [a0, a1] = alongOf(axis, coreParts(core).stair);
  const at = (a: number, out: number) => pointOf(axis, a, line + side * out);
  if (turn?.along) {
    const [near, far] = turn.flip ? [a0, a1] : [a1, a0];
    return { corners: [at(near, 0), at(near, STAIR.widthM), at(far, STAIR.widthM), at(far, 0)], doorOn: 'side' };
  }
  // On the left as you walk in, so every stair goes up the same way round.
  const [left, right] = (axis === 0) === side > 0 ? [a0, a1] : [a1, a0];
  return { corners: [at(left, 0), at(right, 0), at(right, STAIR.depthM), at(left, STAIR.depthM)], doorOn: 'end' };
}
const cornersOf = (r: Rect): Metres[] => [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]];
/** A core as it is drawn. Floor behind it that is too shallow for a room is for pipes, ducts and meters. */
export function corePlan<P>(core: Core, toMap: (ring: Metres[]) => P[]) {
  const { strip: { axis, side, line }, a0, a1, depth, turn } = core;
  const [from, to] = [stairSize(!!turn?.along).depthM, depth].map((out) => line + side * out);
  const { corners, doorOn } = stairway(core);
  return {
    ring: toMap(cornersOf(coreRect(core))),
    stair: toMap(corners),
    doorOn,
    lifts: coreParts(core).lifts.map((l) => toMap(cornersOf(l))),
    services: Math.abs(to - from) > EPS ? toMap(cornersOf(rectOf(axis, a0, a1, Math.min(from, to), Math.max(from, to)))) : null,
  };
}
export const onStrip = (c: Core, k: Corridor, side: 1 | -1) => c.strip.axis === k.axis && c.strip.side === side && Math.abs(c.strip.line - lineOf(k, side)) < 0.01;

export function slicesOf(strip: Strip, corridor: Corridor, cores: Core[], { maxDepthM }: Program, extra: number[] = []): Slice[] {
  const line = lineOf(corridor, strip.side);
  const slices: Slice[] = [];
  for (const bay of strip.bays) {
    const [c0, c1] = strip.side > 0 ? [line, line + bay.depth] : [line - bay.depth, line];
    const inWay = cores.filter((c) => overlap(coreRect(c), rectOf(corridor.axis, bay.a0, bay.a1, c0, c1)) > EPS);
    const cuts = sorted([bay.a0, bay.a1, ...extra, ...inWay.flatMap((c) => {
      const r = coreRect(c);
      return corridor.axis === 0 ? [r.x0, r.x1] : [r.y0, r.y1];
    })].filter((a) => a >= bay.a0 - EPS && a <= bay.a1 + EPS));
    for (let k = 0; k < cuts.length - 1; k++) {
      const middle = (cuts[k] + cuts[k + 1]) / 2;
      const core = inWay.find((c) => {
        const r = coreRect(c);
        const [r0, r1] = corridor.axis === 0 ? [r.x0, r.x1] : [r.y0, r.y1];
        return middle > r0 && middle < r1;
      });
      const behind = core && onStrip(core, corridor, strip.side) ? bay.depth - core.depth : 0;
      const blocked = !!core && (!bay.lit || behind < MIN_ROOM_M);
      const tooDeep = bay.lit ? bay.depth - maxDepthM : 0;
      const buried = tooDeep > DEEP_ENTRY_M ? tooDeep : 0;
      const n = Math.max(1, Math.round((cuts[k + 1] - cuts[k]) / SLICE_M));
      const at = (i: number) => cuts[k] + ((cuts[k + 1] - cuts[k]) * i) / n;
      for (let i = 0; i < n; i++) {
        const prev = slices[slices.length - 1];
        const prevBay = i === 0 && k === 0 ? strip.bays[strip.bays.indexOf(bay) - 1] : bay;
        slices.push({
          a0: at(i),
          a1: at(i + 1),
          base: core ? core.depth : 0,
          inner: core ? Math.max(core.depth, buried) : buried,
          outer: bay.depth,
          lit: bay.lit,
          door: !core && !bay.beyond,
          blocked,
          shutIn: blocked && behind > EPS,
          startWall: k === 0 && i === 0 ? bay.startWall : 0,
          endWall: k === cuts.length - 2 && i === n - 1 ? bay.endWall : 0,
          breaks: !prev || Math.abs(prev.a1 - at(i)) > EPS || prevBay?.block !== bay.block,
        });
      }
    }
  }
  for (const { at, way, clearM, moreM2, moreWallM, moreDoorM } of strip.seams ?? []) {
    for (const s of slices) {
      const off = (s.a0 - at) * way;
      if (off > SAME_SPOT_M && off < clearM + MIN_FACE_M * Number(clearM > SAME_SPOT_M)) s.pinched = true;
    }
    const edge = slices.find((s) => Math.abs((way < 0 ? s.a1 : s.a0) - at) < SAME_SPOT_M);
    if (!edge) continue;
    if (way > 0) edge.breaks = true;
    edge.moreM2 = (edge.moreM2 ?? 0) + moreM2;
    edge.moreWallM = (edge.moreWallM ?? 0) + moreWallM;
    edge.moreDoorM = (edge.moreDoorM ?? 0) + moreDoorM;
  }
  return slices;
}

export const sliceArea = (s: Slice) => (s.a1 - s.a0) * Math.max(0, s.outer - s.inner) + (s.moreM2 ?? 0);
/** The corridor wall behind a slice. */
const sliceDoor = (s: Slice) => s.a1 - s.a0 + (s.moreDoorM ?? 0);
/** The outside wall in front of a slice. */
export const sliceWall = (s: Slice) => (s.lit ? s.a1 - s.a0 : 0) + (s.moreWallM ?? 0);

export const plainCost = (kind: string) => COST.kind[kind as UnitKind];

/** What a home of this size costs, against the size its kind aims for. */
export const sizeCost = (size: UnitSize, area: number) => (area < size.minM2 - EPS || area > size.idealM2 * MAX_OVERSIZE ? Infinity : COST.oversize * area * (area / size.idealM2 - 1) ** 2);

/** What the last call to bestKind would cost. Kept outside so the packer's inner loop makes no objects. */
let kindCostNow = Infinity;
/** The best kind of home for this much floor and window wall, or null. */
function bestKind({ sizes, kindCost = plainCost }: Program, area: number, wall: number, a: number): UnitSize | null {
  let best: UnitSize | null = null;
  kindCostNow = Infinity;
  for (const size of sizes) {
    if (area < size.minM2 - EPS || wall < size.windowWallM - EPS || area > size.idealM2 * MAX_OVERSIZE) continue;
    const off = area / size.idealM2 - 1;
    const cost = COST.oversize * area * off * off + kindCost(size.kind, a);
    if (cost >= kindCostNow) continue;
    best = size;
    kindCostNow = cost;
  }
  return best;
}

/** Floor in slices i to j - 1 with no window in front, or at either end close enough to light it. */
function darkArea(slices: Slice[], i: number, j: number, reachM: number): number {
  const [first, last] = [slices[i], slices[j - 1]];
  let dark = 0;
  for (let k = i; k < j; k++) {
    const s = slices[k];
    if (s.lit) continue;
    const byStart = first.startWall >= MIN_END_WINDOW_M && s.a1 - first.a0 <= reachM + EPS;
    const byEnd = last.endWall >= MIN_END_WINDOW_M && last.a1 - s.a0 <= reachM + EPS;
    if (!byStart && !byEnd) dark += sliceArea(s);
  }
  return dark;
}

/** Narrowest outside wall that can take a window worth opening. */
const MIN_VENT_WALL_M = 1;
/** Whether air can cross a home: outside walls facing two ways, neither too close together nor too far apart. */
export function crossVentilated(slices: Slice[]): boolean {
  const [first, last] = [slices[0], slices[slices.length - 1]];
  const lit = slices.filter((s) => s.lit);
  const openings: [number, number][] = [];
  if (lit.reduce((sum, s) => sum + s.a1 - s.a0, 0) >= MIN_VENT_WALL_M - EPS) openings.push([(lit[0].a0 + lit[lit.length - 1].a1) / 2, lit[0].outer]);
  if (first.startWall >= MIN_VENT_WALL_M) openings.push([first.a0, first.outer - first.startWall / 2]);
  if (last.endWall >= MIN_VENT_WALL_M) openings.push([last.a1, last.outer - last.endWall / 2]);
  return openings.some((p, i) => openings.slice(0, i).some((q) => {
    const path = Math.hypot(p[0] - q[0], p[1] - q[1]);
    return path >= CROSS_VENTILATION.minM - EPS && path <= CROSS_VENTILATION.maxM + EPS;
  }));
}

export const unitArea = (u: Unit) => u.slices.reduce((sum, s) => sum + sliceArea(s), 0);

/** Rows are filled once and scored many times. */
const ventCounts = new WeakMap<Filled, { m2: number; crossed: number }>();
function ventCount(f: Filled): { m2: number; crossed: number } {
  let count = ventCounts.get(f);
  if (!count) {
    const homes = f.units.filter((u) => isHome(u.kind));
    ventCounts.set(f, (count = { m2: homes.reduce((sum, u) => sum + unitArea(u), 0), crossed: homes.filter((u) => crossVentilated(u.slices)).length }));
  }
  return count;
}

/** Roughly how many homes short a floor is of the share that should have air from two sides. */
export function ventShort(filled: Iterable<Filled>): number {
  let [m2, crossed] = [0, 0];
  for (const f of filled) {
    const count = ventCount(f);
    m2 += count.m2;
    crossed += count.crossed;
  }
  return Math.max(0, (CROSS_VENTILATION.share * m2) / TYPICAL_HOME_M2 - crossed);
}

/** Joins a home that starts too far in to the corridor, by a hall along its first door. */
function withHall(part: Slice[]): Slice[] {
  const open = (s: Slice) => s.door && s.inner <= s.base + EPS;
  let run = part.reduce((sum, s) => sum + (open(s) ? sliceDoor(s) : 0), 0);
  if (run >= MIN_DOOR_WALL_M - EPS) return part;
  // It widens whatever already reaches the corridor.
  const fromEnd = open(part[part.length - 1]);
  const widened = (fromEnd ? [...part].reverse() : part).map((s) => {
    if (!s.door || open(s) || run >= HALL_M - EPS) return s;
    run += sliceDoor(s);
    return { ...s, inner: s.base };
  });
  return fromEnd ? widened.reverse() : widened;
}

/** Homes much longer than they are deep, or the other way about, are poor ones. */
const LONG_FROM = 2.2;
function shapeCost(widthM: number, area: number): number {
  const depthM = area / widthM;
  return COST.long * Math.max(0, Math.max(widthM / depthM, depthM / widthM) - LONG_FROM);
}

/** Cuts a strip into homes, wasting as little floor as it can. */
export function fillStrip(slices: Slice[], program: Program, held: Held[] = []): Filled {
  const { sizes, door: doorTo } = program;
  const n = slices.length;
  const cost = new Array<number>(n + 1).fill(Infinity);
  const from = new Array<{ i: number; kind: UnitKind | null; held?: number }>(n + 1);
  cost[0] = 0;
  const endsAt = new Map(held.map((h) => [h.j, h]));
  const inside = slices.map((_, i) => held.some((h) => i >= h.i && i < h.j));
  /** The most a wanted kind can take off the cost. */
  const favour = program.kindCost ? Infinity : 0;
  const smallest = Math.min(...sizes.map((h) => h.minM2)) - EPS;
  const biggest = Math.max(...sizes.map((h) => h.idealM2)) * MAX_OVERSIZE;
  for (let j = 1; j <= n; j++) {
    const last = slices[j - 1];
    const hold = endsAt.get(j);
    if (hold) {
      cost[j] = cost[hold.i];
      from[j] = { i: hold.i, kind: hold.kind, held: hold.id };
    }
    if (inside[j - 1]) continue;
    // Nobody misses the leftover beside a stair with no window.
    cost[j] = cost[j - 1] + (last.blocked ? 0 : (last.lit ? COST.window : COST.spare) * sliceArea(last));
    from[j] = { i: j - 1, kind: null };
    let area = 0;
    let unlit = 0;
    let wall = last.endWall;
    let door = 0;
    let doorRuns = 0;
    let wrapped = 0;
    let depth = 0;
    let inDoor = false;
    for (let i = j - 1; i >= 0; i--) {
      const s = slices[i];
      if (s.blocked || inside[i]) break;
      area += sliceArea(s);
      if (area > biggest) break;
      depth = Math.max(depth, s.outer);
      wall += sliceWall(s);
      if (!s.lit) unlit += sliceArea(s);
      if (s.base > 0) wrapped += sliceArea(s);
      const opens = doorTo === 'corridor' ? s.door : s.lit;
      if (opens) door += doorTo === 'corridor' ? sliceDoor(s) : sliceWall(s);
      if (opens && !inDoor) doorRuns++;
      inDoor = opens;
      if (doorRuns > 1) break;
      if (!s.pinched && !slices[j]?.pinched && cost[i] - favour < cost[j] && door >= (wrapped ? MIN_WRAP_DOOR_M : MIN_DOOR_WALL_M) - EPS && area >= smallest && (unlit <= MAX_DARK_SHARE * area || darkArea(slices, i, j, program.maxDepthM) <= MAX_DARK_SHARE * area)) {
        const kind = bestKind(program, area, wall + s.startWall, (s.a0 + last.a1) / 2);
        const total = kind && depth >= MIN_HOME_DEPTH_M - EPS ? cost[i] + kindCostNow + COST.wrap * wrapped + shapeCost(last.a1 - s.a0, area) + (last.inner > last.base && s.inner > s.base ? COST.hall : 0) : Infinity;
        if (kind && total < cost[j]) {
          cost[j] = total;
          from[j] = { i, kind: kind.kind };
        }
      }
      if (s.breaks) break;
    }
  }
  const units: Unit[] = [];
  const spare: Slice[][] = [];
  for (let j = n; j > 0; j = from[j].i) {
    const { i, kind, held: id } = from[j];
    const part = slices.slice(i, j);
    if (kind) units.push({ kind, slices: withHall(part), ...(id === undefined ? {} : { held: id }) });
    else if (!part[0].blocked || part[0].shutIn) {
      const next = spare[spare.length - 1];
      if (next && Math.abs(next[0].a0 - part[0].a1) < EPS && next[0].outer === part[0].outer && next[0].inner === part[0].inner) next.unshift(...part);
      else spare.push([...part]);
    }
  }
  // Floor too far from a window to use, whatever is in front of it.
  const buried = slices.reduce((sum, s) => sum + (s.blocked ? 0 : (s.a1 - s.a0) * (s.inner - s.base)), 0);
  return { units, spare, cost: cost[n] + COST.spare * buried };
}

/** The slices from a0 to a1 if one home of any kind can take exactly those, however big it comes out. */
export function stretchOf(slices: Slice[], sizes: readonly UnitSize[], a0: number, a1: number): Omit<Held, 'id'> | null {
  const i = slices.findIndex((s) => Math.abs(s.a0 - a0) <= SAME_SPOT_M);
  const j = slices.findIndex((s) => Math.abs(s.a1 - a1) <= SAME_SPOT_M) + 1;
  if (i < 0 || j <= i) return null;
  const part = slices.slice(i, j);
  if (part.some((s, n) => s.blocked || (n > 0 && s.breaks)) || part[0].pinched || slices[j]?.pinched) return null;
  const area = part.reduce((sum, s) => sum + sliceArea(s), 0);
  const dark = darkArea(slices, i, j, PROGRAMS.apartments.maxDepthM);
  const doorRuns = part.filter((s, n) => s.door && !part[n - 1]?.door).length;
  if (doorRuns !== 1 || part.reduce((sum, s) => sum + (s.door ? sliceDoor(s) : 0), 0) < MIN_DOOR_WALL_M || dark > MAX_DARK_SHARE * area) return null;
  const kind = biggestKind(sizes, area, part.reduce((sum, s) => sum + sliceWall(s), 0) + part[0].startWall + part[part.length - 1].endWall);
  return kind ? { i, j, kind } : null;
}
export const biggestKind = (sizes: readonly UnitSize[], area: number, wall: number) => sizes.filter((h): h is HomeSize => isHome(h.kind) && h.minM2 <= area + EPS && h.windowWallM <= wall + EPS).pop()?.kind;

/** The same for two rows that come out the same. */
export const rowKey = ({ side, bays, seams }: Strip, k: Corridor) => JSON.stringify([side, seams?.map((s) => [s.way, ...[s.at, s.clearM, s.moreM2, s.moreWallM, s.moreDoorM].map(mm)]), [k.axis, k.c0, k.a0, k.a1].map(mm), bays.map((b) => [mm(b.a0), mm(b.a1), mm(b.depth), b.lit, b.beyond, b.block, mm(b.startWall), mm(b.endWall)])]);
const mm = (v: number) => Math.round(v * 1000);

/** Lays out one row, holding the stretches the person has fixed. */
export function fillRow(strip: Strip, corridor: Corridor, cores: Core[], program: Program, stretches: Stretch[] = []): Filled {
  const slices = slicesOf(strip, corridor, cores, program, stretches.flatMap((s) => [s.a0, s.a1]));
  const held: Held[] = [];
  for (const { a0, a1, id } of stretches) {
    // A home already held stays, even if the smallest sizes have gone up since.
    const found = stretchOf(slices, program.sizes, a0, a1) ?? stretchOf(slices, HOME_SIZES, a0, a1);
    if (found && !held.some((h) => h.i < found.j && h.j > found.i)) held.push({ ...found, id });
  }
  return fillStrip(slices, program, held);
}

/** Fills a strip whose blocks may have different uses. Nothing runs across from one use to another. */
export function fillByUse(strip: Strip, corridor: Corridor, cores: Core[], useOf: (block: string) => FloorUse, homes: Program, stretches?: Stretch[]): Filled {
  const runs: { use: FloorUse; bays: Bay[] }[] = [];
  for (const bay of strip.bays) {
    const use = useOf(bay.block);
    const last = runs[runs.length - 1];
    if (last?.use === use) last.bays.push(bay);
    else runs.push({ use, bays: [bay] });
  }
  const parts = runs.map(({ use, bays }) => (use === 'apartments' ? fillRow({ ...strip, bays }, corridor, cores, homes, stretches) : fillRow({ ...strip, bays }, corridor, cores, PROGRAMS[use])));
  return { units: parts.flatMap((p) => p.units), spare: parts.flatMap((p) => p.spare), cost: parts.reduce((sum, p) => sum + p.cost, 0) };
}

/** Which of the kept homes are in this row, and where. */
export function stretchesIn(strip: Strip, corridor: Corridor, kept: [Metres, Metres][]): Stretch[] {
  const line = lineOf(corridor, strip.side);
  return kept.flatMap(([p, q], id) => {
    const inRow = (m: Metres) => {
      const out = (m[1 - corridor.axis] - line) * strip.side;
      return strip.bays.some((b) => m[corridor.axis] >= b.a0 - SAME_SPOT_M && m[corridor.axis] <= b.a1 + SAME_SPOT_M && out > 0 && out < b.depth);
    };
    const [a0, a1] = [Math.min(p[corridor.axis], q[corridor.axis]), Math.max(p[corridor.axis], q[corridor.axis])];
    return inRow(p) && inRow(q) && a1 - a0 > 1 ? [{ a0, a1, id }] : [];
  });
}

export const isHome = (kind: UnitKind): kind is HomeKind => HOME_SIZES.some((h) => h.kind === kind);
