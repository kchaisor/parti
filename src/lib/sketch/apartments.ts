import type { Position } from '../geo';
import {
  EGRESS,
  HOME_SIZES,
  LIFT,
  PROGRAMS,
  MIN_HOME_DEPTH_M,
  CORRIDOR_M,
  DOUBLE_LOADED_M,
  SINGLE_LOADED_M,
  TOWNHOUSE_FLOORS,
  STAIR,
  liftsFor,
  type FloorUse,
  type HomeKind,
  type HomeSize,
  type PremisesKind,
  type Program,
  type UnitSize,
} from './apartmentRules';
import type { Block } from './blocks';
import { signedAreaM } from './clip';
import { EPS, acrossOf, alongOf, corridorRect, corridorsOf, junction, overlap, pointOf, rectOf, type Axis, type Corridor, type Rect } from './corridors';
import { topOf, type FloorHeights } from './floors';
import { floorPlate, storeysAt, type FloorPlate } from './floorPlate';
import { sizesFor, targetsOf, type CorePin, type Layout } from './layout';
import { fitMix, type MixStrip } from './mix';
import type { Metres } from './projection';

export interface Home {
  kind: HomeKind;
  ring: Position[];
  areaM2: number;
  /** Outside wall it has for windows. */
  windowWallM: number;
  label: Position;
  /** Which of the floor's rows it is in, and where along it. */
  row: number;
  a0: number;
  a1: number;
  /** Locked, merged or resized by hand. */
  kept: boolean;
}
/** The homes on one side of a corridor. */
export interface Row {
  /** Whether one home can take exactly this stretch. */
  fits: (a0: number, a1: number) => boolean;
  /** How far along the row a point on the map is. */
  along: (p: Position) => number;
  /** A point on the map this far along the row, half way out from the corridor. */
  at: (a: number) => Position;
}
/** A shop, office or townhouse. Shops and townhouses have their own door to the outside. */
export interface Premises {
  kind: PremisesKind;
  ring: Position[];
  /** On all its floors. */
  areaM2: number;
  floors: number;
  frontageM: number;
  /** The ways its outside walls face, in degrees from north. */
  facingDeg: number[];
  label: Position;
}
export interface CorePlan {
  ring: Position[];
  stair: Position[];
  lifts: Position[][];
}
export type Loading = 'double' | 'single' | 'none';
export interface WingPlan {
  loading: Loading;
  depthM: number;
  ring: Position[];
}
/** Floors that share one plan. Floor 1 is the ground floor. */
export interface FloorPlan {
  from: number;
  to: number;
  /** What these floors are for, most floor area first. */
  uses: FloorUse[];
  /** Apartments. */
  homes: Home[];
  rows: Row[];
  /** Shops, offices or townhouses. A townhouse is counted once for its two floors, the others on each floor. */
  premises: Premises[];
  corridors: Position[][];
  cores: CorePlan[];
  /** Ways in from the side of the building, on the ground floor. */
  lobbies: Position[][];
  /** Floor no home can use: too far from a window, or too small. */
  spare: { ring: Position[]; areaM2: number }[];
  wings: WingPlan[];
  areaM2: number;
  /** Every home's door is close enough to its stairs. */
  escapes: boolean;
}
/** A corridor the person can move. */
export interface CorridorGrip {
  at: Position;
  /** Compass directions of its two sides, in degrees: towards `one` and `other`. */
  sidesDeg: [number, number];
  loading: Loading;
  /** Which side has the homes when it is single loaded: 0 or 1, matching sidesDeg. */
  homesOn: 0 | 1 | null;
  depthM: number;
  /** Points that put the corridor in the middle, or leave homes on one side only. Middle is null when the wing is too shallow. */
  middle: Position | null;
  oneSide: [Position, Position];
  chosen: boolean;
}
export type ApartmentPlan =
  | {
      kind: 'ok';
      floors: FloorPlan[];
      stairs: number;
      lifts: number;
      ground: GroundFloor;
      ranges: FloorRange[];
      cores: CorePin[];
      corridors: CorridorGrip[];
      /** Where one more stair would shorten the walks most. */
      nextStair: Position | null;
      /** Homes held by hand that no longer fit anywhere, so Parti laid them out again. */
      dropped: number;
    }
  | { kind: 'none'; reason: string };

export const NOT_SQUARE = 'Parti can only lay out apartments where the walls are close to square. This outline has curved or angled walls.';
export const TOO_NARROW = `Too narrow for apartments off a corridor. It needs to be at least ${SINGLE_LOADED_M.toFixed(1)} m deep.`;

type UnitKind = HomeKind | PremisesKind;

const SLICE_M = 0.5;
const CORE_STEP_M = 1.5;
/** Finer steps for a stair the person drags. */
const PIN_STEP_M = 0.5;
/** A bedroom fits behind a stair from this depth. */
const MIN_ROOM_M = 3;
const MIN_DOOR_WALL_M = 1.2;
const SAME_SPOT_M = 0.02;
/** How much of a home can sit where it has no window wall in front of it. */
const MAX_DARK_SHARE = 0.25;
const MAX_OVERSIZE = 1.6;
const MAX_STAIRS = 7;
const TRIALS = 24;
const SEEDS = 24;
const TUNING_ROUNDS = 2;

/** Weights for choosing between layouts, all in square metres of wasted floor. Working guesses. */
const COST = { spare: 2.5, oversize: 4, core: 1, failedDoor: 2000, northCore: 4, cornerCore: 90, liftWalkPerM: 1.5, kind: { studio: 40, one: 0, two: 0, three: 4, shop: 0, office: 0, town2: 0, town3: 0 } as Record<UnitKind, number> };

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
  /** Length of outside wall at each end, from the corridor out. */
  startWall: number;
  endWall: number;
}
/** The floor on one side of a corridor. */
export interface Strip {
  corridor: number;
  side: 1 | -1;
  bays: Bay[];
}
export interface Core {
  strip: { axis: Axis; side: 1 | -1; line: number };
  a0: number;
  a1: number;
  depth: number;
  lifts: number;
}
/** What the ground floor was made from, so entrances can be moved without working the building out again. */
export interface GroundFloor {
  lowestStoreys: number;
  plate: FloorPlate;
  corridors: Corridor[];
  strips: Strip[];
  cores: Core[];
}
/** Floors that share corridors, stairs and lifts. */
export interface FloorRange {
  from: number;
  to: number;
  /** Draws some of these floors again, with a use for each block and lobbies cut through. */
  redraw: (from: number, to: number, useOf: (block: string) => FloorUse, lobbies: Core[]) => FloorPlan;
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
}
/** Slices i to j - 1, held as one home. */
interface Held {
  i: number;
  j: number;
  kind: HomeKind;
  id: number;
}
/** A stretch of a row to hold as one home. */
interface Stretch {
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

/** Up to n of a list, evenly spaced, so the trials differ. */
const spread = <T>(list: T[], n: number): T[] => (list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.floor((i * list.length) / n)]));

export const lineOf = (k: Corridor, side: 1 | -1) => (side > 0 ? k.c1 : k.c0);
const sorted = (values: number[]) => values.sort((a, b) => a - b).filter((v, i, all) => i === 0 || v - all[i - 1] > EPS);

/** Shares the floor out between the corridors, one strip to each side of each. */
function stripsOf(plate: FloorPlate, level: number, corridors: Corridor[]): { strips: Strip[]; left: Rect[] } {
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
  /** The block with most of these cells. */
  const ownerOf = (cells: [number, number][]) => {
    const share = new Map<string, { storeys: number; m2: number }>();
    for (const [i, j] of cells) {
      const r = cellRect(i, j);
      const own = plate.owner[indexIn(plate.xs, (r.x0 + r.x1) / 2)]?.[indexIn(plate.ys, (r.y0 + r.y1) / 2)];
      if (own) share.set(own.path, { storeys: own.storeys, m2: (share.get(own.path)?.m2 ?? 0) + (r.x1 - r.x0) * (r.y1 - r.y0) });
    }
    const [block, { storeys: tall }] = [...share].reduce((a, b) => (b[1].m2 > a[1].m2 ? b : a));
    return { block, storeys: tall };
  };

  const strips: Strip[] = [];
  corridors.forEach((k, index) => {
    const along = k.axis === 0 ? xs : ys;
    const across = k.axis === 0 ? ys : xs;
    const [w0, w1] = acrossOf(k.axis, k.wing);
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
        let c = first;
        for (; c >= 0 && c < across.length - 1; c += side) {
          const at = cell(k.axis, a, c);
          if (!built(at) || taken[at[0]][at[1]]) break;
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
      if (bays.length) strips.push({ corridor: index, side, bays });
    }
  });
  const left = storeys.flatMap((column, i) => column.flatMap((n, j) => (n && !taken[i][j] ? [cellRect(i, j)] : [])));
  return { strips, left };
}

export const coreRect = (c: Core): Rect => rectOf(c.strip.axis, c.a0, c.a1, ...(c.strip.side > 0 ? [c.strip.line, c.strip.line + c.depth] : [c.strip.line - c.depth, c.strip.line]) as [number, number]);
const onStrip = (c: Core, k: Corridor, side: 1 | -1) => c.strip.axis === k.axis && c.strip.side === side && Math.abs(c.strip.line - lineOf(k, side)) < 0.01;

function slicesOf(strip: Strip, corridor: Corridor, cores: Core[], { maxDepthM }: Program, extra: number[] = []): Slice[] {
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
      const buried = bay.lit ? Math.max(0, bay.depth - maxDepthM) : 0;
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
  return slices;
}

const sliceArea = (s: Slice) => (s.a1 - s.a0) * Math.max(0, s.outer - s.inner);

const plainCost = (kind: string) => COST.kind[kind as UnitKind];

/** The best kind of home for this much floor and window wall, or null. */
function bestKind({ sizes, kindCost = plainCost }: Program, area: number, wall: number, a: number): { size: UnitSize; cost: number } | null {
  let best: { size: UnitSize; cost: number } | null = null;
  for (const size of sizes) {
    if (area < size.minM2 - EPS || wall < size.windowWallM - EPS || area > size.idealM2 * MAX_OVERSIZE) continue;
    const off = area / size.idealM2 - 1;
    const cost = COST.oversize * area * off * off + kindCost(size.kind, a);
    if (!best || cost < best.cost) best = { size, cost };
  }
  return best;
}

/** Cuts a strip into homes, wasting as little floor as it can. */
function fillStrip(slices: Slice[], program: Program, held: Held[] = []): Filled {
  const { sizes, door: doorTo } = program;
  const n = slices.length;
  const cost = new Array<number>(n + 1).fill(Infinity);
  const from = new Array<{ i: number; kind: UnitKind | null; held?: number }>(n + 1);
  cost[0] = 0;
  const endsAt = new Map(held.map((h) => [h.j, h]));
  const inside = slices.map((_, i) => held.some((h) => i >= h.i && i < h.j));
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
    cost[j] = cost[j - 1] + (last.blocked ? 0 : COST.spare * sliceArea(last));
    from[j] = { i: j - 1, kind: null };
    let [area, dark, wall, door, doorRuns] = [0, 0, last.endWall, 0, 0];
    let inDoor = false;
    for (let i = j - 1; i >= 0; i--) {
      const s = slices[i];
      if (s.blocked || inside[i]) break;
      area += sliceArea(s);
      if (area > biggest) break;
      if (s.lit) wall += s.a1 - s.a0;
      else dark += sliceArea(s);
      const opens = doorTo === 'corridor' ? s.door : s.lit;
      if (opens) door += s.a1 - s.a0;
      if (opens && !inDoor) doorRuns++;
      inDoor = opens;
      if (doorRuns > 1) break;
      if (door >= MIN_DOOR_WALL_M && dark <= MAX_DARK_SHARE * area) {
        const kind = bestKind(program, area, wall + s.startWall, (s.a0 + last.a1) / 2);
        if (kind && cost[i] + kind.cost < cost[j]) {
          cost[j] = cost[i] + kind.cost;
          from[j] = { i, kind: kind.size.kind };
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
    if (kind) units.push({ kind, slices: part, ...(id === undefined ? {} : { held: id }) });
    else if (!part[0].blocked || part[0].shutIn) {
      const next = spare[spare.length - 1];
      if (next && Math.abs(next[0].a0 - part[0].a1) < EPS && next[0].outer === part[0].outer && next[0].inner === part[0].inner) next.unshift(...part);
      else spare.push([...part]);
    }
  }
  return { units, spare, cost: cost[n] };
}

/** The slices from a0 to a1 if one home of any kind can take exactly those, however big it comes out. */
function stretchOf(slices: Slice[], sizes: readonly UnitSize[], a0: number, a1: number): Omit<Held, 'id'> | null {
  const i = slices.findIndex((s) => Math.abs(s.a0 - a0) <= SAME_SPOT_M);
  const j = slices.findIndex((s) => Math.abs(s.a1 - a1) <= SAME_SPOT_M) + 1;
  if (i < 0 || j <= i) return null;
  const part = slices.slice(i, j);
  if (part.some((s, n) => s.blocked || (n > 0 && s.breaks))) return null;
  const area = part.reduce((sum, s) => sum + sliceArea(s), 0);
  const total = (of: (s: Slice) => boolean) => part.reduce((sum, s) => sum + (of(s) ? s.a1 - s.a0 : 0), 0);
  const dark = part.reduce((sum, s) => sum + (s.lit ? 0 : sliceArea(s)), 0);
  const doorRuns = part.filter((s, n) => s.door && !part[n - 1]?.door).length;
  if (doorRuns !== 1 || total((s) => s.door) < MIN_DOOR_WALL_M || dark > MAX_DARK_SHARE * area) return null;
  const kind = biggestKind(sizes, area, total((s) => s.lit) + part[0].startWall + part[part.length - 1].endWall);
  return kind ? { i, j, kind } : null;
}
const biggestKind = (sizes: readonly UnitSize[], area: number, wall: number) => sizes.filter((h): h is HomeSize => isHome(h.kind) && h.minM2 <= area + EPS && h.windowWallM <= wall + EPS).pop()?.kind;

/** Lays out one row, holding the stretches the person has fixed. */
function fillRow(strip: Strip, corridor: Corridor, cores: Core[], program: Program, stretches: Stretch[] = []): Filled {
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
function fillByUse(strip: Strip, corridor: Corridor, cores: Core[], useOf: (block: string) => FloorUse, homes: Program, stretches?: Stretch[]): Filled {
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
function stretchesIn(strip: Strip, corridor: Corridor, kept: [Metres, Metres][]): Stretch[] {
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

/** Walking distances along the corridors. */
function walker(corridors: Corridor[]) {
  const routes = corridors.map((_, start) => {
    const found = new Map<number, { out: number; between: number; into: number }>();
    const visit = (at: number, enter: number, out: number | null, between: number) => {
      corridors.forEach((k, next) => {
        if (next === start || found.has(next)) return;
        const meet = junction(corridors[at], k);
        if (!meet) return;
        const first = out ?? meet[0];
        const so = out === null ? 0 : between + Math.abs(meet[0] - enter);
        found.set(next, { out: first, between: so, into: meet[1] });
        visit(next, meet[1], first, so);
      });
    };
    visit(start, 0, null, 0);
    return found;
  });
  return {
    joined: (p: number, q: number) => p === q || routes[p].has(q),
    distance: (p: Stop, q: Stop) => {
      if (p.corridor === q.corridor) return Math.abs(p.a - q.a);
      const r = routes[p.corridor].get(q.corridor);
      return r ? Math.abs(p.a - r.out) + r.between + Math.abs(q.a - r.into) : Infinity;
    },
  };
}
interface Stop {
  corridor: number;
  a: number;
}
type Walk = ReturnType<typeof walker>['distance'];

/** How far to a stair, or to the first spot with a choice of two. */
function escapeM(from: Stop, stairs: Stop[], walk: Walk): number {
  if (!stairs.length) return Infinity;
  const d = stairs.map((s) => walk(from, s));
  let best = Math.min(...d);
  for (let i = 0; i < stairs.length; i++) for (let j = 0; j < i; j++) best = Math.min(best, (d[i] + d[j] - walk(stairs[i], stairs[j])) / 2);
  return best;
}

/** How many pairs of stairs are too close together, or too far from the rest. */
function badSpacing(stairs: Stop[], walk: Walk): number {
  let bad = 0;
  for (let i = 0; i < stairs.length; i++) for (let j = 0; j < i; j++) if (walk(stairs[i], stairs[j]) < EGRESS.apartMinM) bad++;
  const reached = new Set(stairs.length ? [0] : []);
  for (let grew = true; grew; ) {
    grew = false;
    stairs.forEach((s, i) => {
      if (!reached.has(i) && [...reached].some((r) => walk(s, stairs[r]) <= EGRESS.apartMaxM)) {
        reached.add(i);
        grew = true;
      }
    });
  }
  return bad + stairs.length - reached.size;
}

interface Level {
  level: number;
  corridors: Corridor[];
}
interface Group extends Solved {
  /** Checks the escape paths again for another way of filling the same rows. */
  check: (filled: Filled[]) => number;
}
interface Solved {
  cores: Core[];
  filled: Filled[];
  failed: number;
}

interface Pin {
  at: Metres;
  lift: boolean;
  landed: boolean;
}
const coreMiddle = (c: Core): Metres => {
  const r = coreRect(c);
  return [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2];
};
function nearestCorridor(corridors: Corridor[], [x, y]: Metres): Corridor {
  const off = (k: Corridor) => {
    const r = corridorRect(k);
    return Math.hypot(Math.max(r.x0 - x, 0, x - r.x1), Math.max(r.y0 - y, 0, y - r.y1));
  };
  return corridors.reduce((best, k) => (off(k) < off(best) ? k : best));
}

/** Places the stairs and lifts for one joined-up set of corridors, trying positions and keeping the one that wastes least. */
function solveGroup(plate: FloorPlate, here: Level, below: Level[], strips: Strip[], members: Set<number>, fixed: Core[], heights: FloorHeights, tallest: number, homes: Program, pins: Pin[], lowest: boolean, stretches: Map<Strip, Stretch[]>): Group {
  const { corridors, level } = here;
  const { distance } = walker(corridors);
  const mine = strips.filter((s) => members.has(s.corridor));
  const stopOf = (c: Core): Stop | null => {
    const s = mine.find((m) => onStrip(c, corridors[m.corridor], m.side) && c.a1 > corridors[m.corridor].a0 && c.a0 < corridors[m.corridor].a1);
    return s ? { corridor: s.corridor, a: c.a0 + STAIR.widthM / 2 } : null;
  };
  const memo = new Map<string, Filled>();
  const fill = (cores: Core[]) =>
    mine.map((s, i) => {
      const k = corridors[s.corridor];
      const key = `${i}|${cores.filter((c) => fixed.includes(c) || onStrip(c, k, s.side)).map((c) => `${c.a0.toFixed(2)},${c.a1.toFixed(2)}`).join('|')}`;
      let f = memo.get(key);
      if (!f) memo.set(key, (f = fillRow(s, k, cores, homes, stretches.get(s))));
      return f;
    });
  const failures = (cores: Core[], filled: Filled[]) => {
    if (level === 1) return 0;
    const stairs = cores.flatMap((c) => stopOf(c) ?? []);
    let failed = badSpacing(stairs, distance);
    filled.forEach((f, i) => {
      for (const u of f.units) {
        const doors = u.slices.filter((s) => s.door);
        const corridor = mine[i].corridor;
        const spots = doors.length ? [doors[0].a0 + 0.5, doors[doors.length - 1].a1 - 0.5] : [];
        if (Math.min(Infinity, ...spots.map((a) => escapeM({ corridor, a }, stairs, distance))) > EGRESS.doorM + EPS) failed++;
      }
    });
    return failed;
  };

  const already = fixed.filter(stopOf);
  const done = (solved: Solved): Group => ({ ...solved, check: (filled) => failures([...already.filter((c) => !solved.cores.includes(c)), ...solved.cores], filled) });
  const minStairs = topOf(heights, tallest - 1) > EGRESS.twoStairsAboveM ? 2 : 1;
  if (level === 1) return done({ cores: [], filled: fill(fixed), failed: 0 });

  const floorM2 = [...members].reduce((sum, i) => sum + overlap(corridorRect(corridors[i]), corridors[i].wing), 0) + mine.reduce((sum, s) => sum + s.bays.reduce((n, b) => n + (b.a1 - b.a0) * b.depth, 0), 0);
  const lifts = liftsFor(level, floorM2);
  const candidates = (withLifts: boolean, step = CORE_STEP_M): Core[] => {
    const width = STAIR.widthM + (withLifts ? lifts * LIFT.widthM : 0);
    const found = mine.flatMap((s) => {
      const k = corridors[s.corridor];
      const bays = s.bays.filter((b) => !b.beyond && b.depth >= MIN_HOME_DEPTH_M - EPS);
      const starts = new Set<number>();
      for (const b of bays) {
        for (const a of [b.a0, b.a1 - width, b.a1, b.a0 - width]) starts.add(a);
        for (let a = b.a0 + step; a < b.a1; a += step) starts.add(a);
      }
      const taken = stretches.get(s) ?? [];
      for (const t of taken) for (const a of [t.a0 - width, t.a1]) starts.add(a);
      return [...starts].flatMap((a0): Core[] => {
        const a1 = a0 + width;
        if (taken.some((t) => t.a0 < a1 - SAME_SPOT_M && t.a1 > a0 + SAME_SPOT_M)) return [];
        if (a0 < k.a0 - EPS || a1 > k.a1 + EPS) return [];
        const under = bays.filter((b) => b.a1 > a0 + EPS && b.a0 < a1 - EPS);
        if (under.reduce((sum, b) => sum + Math.min(b.a1, a1) - Math.max(b.a0, a0), 0) < width - EPS) return [];
        const spareDepth = Math.min(...under.map((b) => b.depth)) - STAIR.depthM;
        const core: Core = { strip: { axis: k.axis, side: s.side, line: lineOf(k, s.side) }, a0, a1, depth: spareDepth < MIN_ROOM_M ? STAIR.depthM + spareDepth : STAIR.depthM, lifts: withLifts ? lifts : 0 };
        const r = coreRect(core);
        return below.some((l) => l.corridors.some((o) => overlap(corridorRect(o), r) > EPS)) || [...fixed, ...already].some((f) => overlap(coreRect(f), r) > EPS) ? [] : [core];
      });
    });
    // The corridors below should pass the same doors, so nobody arrives at a wall.
    const lands = found.filter((c) => below.every((l) => l.corridors.some((o) => onStrip(c, o, c.strip.side) && c.a0 >= o.a0 - EPS && c.a1 <= o.a1 + EPS)));
    return lands.length ? lands : found;
  };

  // The person's own stairs first. With a lift among them they are the whole answer, and Parti only says if they fall short.
  for (const pin of pins) {
    if (pin.landed || (!lowest && storeysAt(plate, pin.at) < level)) continue;
    const spots = candidates(pin.lift, PIN_STEP_M);
    const off = (c: Core) => Math.hypot(coreMiddle(c)[0] - pin.at[0], coreMiddle(c)[1] - pin.at[1]);
    // Another part of the building may be nearer.
    const near = corridors.findIndex((k) => k === nearestCorridor(corridors, pin.at));
    if (!spots.length || !members.has(near)) continue;
    already.push(spots.reduce((best, c) => (off(c) < off(best) ? c : best)));
    pin.landed = true;
  }
  const placed = already.filter((c) => !fixed.includes(c));
  if (placed.length && already.some((c) => c.lifts > 0)) {
    const filled = fill([...fixed, ...placed]);
    return done({ cores: placed, filled, failed: failures(already, filled) + Math.max(0, minStairs - already.length) });
  }

  const samples: Stop[] = corridors.flatMap((k, corridor) => {
    if (!members.has(corridor)) return [];
    const n = Math.max(1, Math.ceil((k.a1 - k.a0) / 2));
    return Array.from({ length: n + 1 }, (_, i) => ({ corridor, a: k.a0 + ((k.a1 - k.a0) * i) / n }));
  });
  /** A home beside the last stair can reach this far past it and still have its door close by. */
  const reach = EGRESS.doorM + 7;
  const stops = new Map<Core, Stop>();
  const stop = (c: Core) => {
    let s = stops.get(c);
    if (!s) stops.set(c, (s = stopOf(c)!));
    return s;
  };
  const uncovered = (cores: Core[]) => {
    const stairs = cores.map(stop);
    return samples.filter((p) => escapeM(p, stairs, distance) > reach).length + 5 * badSpacing(stairs, distance);
  };
  /** Rough cost of a spot before the homes are laid out: the window wall it uses up. */
  const rough = (c: Core) => {
    const s = mine.find((m) => onStrip(c, corridors[m.corridor], m.side))!;
    const lit = s.bays.reduce((sum, b) => sum + (b.lit ? Math.max(0, Math.min(b.a1, c.a1) - Math.max(b.a0, c.a0)) : 0), 0);
    return lit;
  };
  const sunny = (c: Core) => COST.northCore * Math.max(0, Math.cos((plate.facingDeg(pointOf(c.strip.axis, 0, c.strip.side)) * Math.PI) / 180));

  /** The end of a wing has windows on two sides, so a stair there wastes a good corner. */
  const corner = (c: Core) => {
    const s = mine.find((m) => onStrip(c, corridors[m.corridor], m.side))!;
    return s.bays.some((b) => (b.startWall > 0 && Math.abs(b.a0 - c.a0) < 1) || (b.endWall > 0 && Math.abs(b.a1 - c.a1) < 1)) ? COST.cornerCore : 0;
  };
  const longestWalk = (cores: Core[]) => {
    const lift = cores.filter((c) => c.lifts > 0).map(stop);
    return Math.max(0, ...samples.map((p) => Math.min(...lift.map((l) => distance(p, l)))));
  };

  const hasLift = already.some((c) => c.lifts > 0);
  const main = hasLift ? [] : candidates(true);
  const extra = candidates(false);
  let sets: Core[][] = hasLift ? [already] : main.map((c) => [...already, c]);
  let best: (Solved & { score: number }) | null = null;
  const tryAll = (options: Core[][]) => {
    let better = false;
    for (const cores of options) {
      const filled = fill([...fixed.filter((f) => !cores.includes(f)), ...cores]);
      const failed = failures(cores, filled);
      const added = cores.filter((c) => !fixed.includes(c));
      const score = failed * COST.failedDoor + filled.reduce((sum, f) => sum + f.cost, 0) + added.reduce((sum, c) => sum + COST.core * (c.a1 - c.a0) * c.depth + sunny(c) + corner(c), COST.liftWalkPerM * longestWalk(cores));
      if (best && score >= best.score - EPS) continue;
      best = { cores: added, filled, failed, score };
      better = true;
    }
    return better;
  };
  const clear = (cores: Core[]) => cores.every((c, i) => cores.every((o, j) => j >= i || overlap(coreRect(o), coreRect(c)) <= EPS));
  /** Moves one stair at a time to wherever the floor works better. */
  const tune = () => {
    for (let round = 0; round < TUNING_ROUNDS; round++) {
      let better = false;
      const own = () => (best as unknown as Solved).cores.filter((c) => !placed.includes(c));
      for (let i = 0; i < own().length; i++) {
        const cores = own();
        const options = (cores[i].lifts ? main : extra).map((c) => [...already, ...cores.map((o, j) => (j === i ? c : o))]);
        better = tryAll(options.filter(clear)) || better;
      }
      if (!better) return;
    }
  };
  for (let count = already.length + (hasLift ? 0 : 1); sets.length && count <= MAX_STAIRS; count++) {
    const ranked = sets.map((cores) => ({ cores, gap: uncovered(cores), rough: cores.reduce((sum, c) => sum + (fixed.includes(c) ? 0 : rough(c)), 0) })).sort((a, b) => a.gap - b.gap || a.rough - b.rough);
    if (count >= minStairs) {
      const good = ranked.filter((r) => r.gap === ranked[0].gap);
      tryAll(spread(good, TRIALS).map((r) => r.cores));
      tune();
      if ((best as Solved | null)?.failed === 0) break;
    }
    const seeds = count === 1 ? ranked : spread(ranked.slice(0, Math.ceil(ranked.length / 2)), SEEDS);
    sets = seeds.flatMap(({ cores }) => extra.flatMap((c) => (cores.some((o) => overlap(coreRect(o), coreRect(c)) > EPS) ? [] : [[...cores, c]])));
  }
  return done(best ?? { cores: placed, filled: fill([...fixed, ...placed]), failed: 1 });
}

const ringOf = (r: Rect): Metres[] => [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]];

function tidyRing(ring: Metres[]): Metres[] {
  const apart = ring.filter((p, i) => { const q = ring[(i + ring.length - 1) % ring.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-4; });
  return apart.filter((p, i) => {
    const [a, b] = [apart[(i + apart.length - 1) % apart.length], apart[(i + 1) % apart.length]];
    return Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) > 1e-4;
  });
}

/** The outline of a run of slices, in and out along both sides. */
function sliceRing(slices: Slice[], k: Corridor, side: 1 | -1): Metres[] {
  const at = (a: number, d: number) => pointOf(k.axis, a, lineOf(k, side) + side * d);
  const ring = [...slices.flatMap((s) => [at(s.a0, s.outer), at(s.a1, s.outer)]), ...[...slices].reverse().flatMap((s) => [at(s.a1, s.inner), at(s.a0, s.inner)])];
  return tidyRing(ring);
}

/** Neighbouring slices cut to the same depths. */
function runsOf(slices: Slice[]): Slice[][] {
  const runs: Slice[][] = [];
  for (const s of slices) {
    const last = runs[runs.length - 1]?.[0];
    if (last && last.base === s.base && last.inner === s.inner) runs[runs.length - 1].push(s);
    else runs.push([s]);
  }
  return runs;
}

const isHome = (kind: UnitKind): kind is HomeKind => HOME_SIZES.some((h) => h.kind === kind);

const useFor = (kind: UnitKind) => (Object.keys(PROGRAMS) as FloorUse[]).find((use) => PROGRAMS[use].sizes.some((s) => s.kind === kind))!;

interface DrawnFloor {
  /** Home sizes, with the person's own smallest areas. */
  program: Program;
  from: number;
  to: number;
  corridors: Corridor[];
  left: Rect[];
  filled: Map<Strip, Filled>;
  cores: Core[];
  lobbies: Core[];
  escapes: boolean;
}

/** Puts one floor's plan back on the map, with walls where they were drawn. */
function drawFloor(plate: FloorPlate, { program, from, to, corridors, left, filled, cores, lobbies, escapes }: DrawnFloor): FloorPlan {
  const toMap = (ring: Metres[]) => ring.map((p) => plate.toMap(plate.toDrawn(p)));
  const drawnArea = (ring: Metres[]) => Math.abs(signedAreaM(ring.map(plate.toDrawn)));
  const homes: Home[] = [];
  const rows: Row[] = [];
  const premises: Premises[] = [];
  const areaFor = new Map<FloorUse, number>();
  const spare: FloorPlan['spare'] = [];
  const addSpare = (ring: Metres[]) => {
    const areaM2 = drawnArea(ring);
    if (areaM2 > 0.5) spare.push({ ring: toMap(ring), areaM2 });
  };
  left.forEach((r) => addSpare(ringOf(r)));
  const used = new Map<string, number>();
  for (const [strip, f] of filled) {
    const k = corridors[strip.corridor];
    const row = rows.length;
    const depth = Math.min(...strip.bays.map((b) => b.depth));
    rows.push({
      fits: (a0, a1) => stretchOf(slicesOf(strip, k, [...cores, ...lobbies.filter((l) => onStrip(l, k, strip.side))], program, [a0, a1]), program.sizes, a0, a1) !== null,
      along: (p) => plate.fromMap(p)[k.axis],
      at: (a) => plate.toMap(pointOf(k.axis, a, lineOf(k, strip.side) + (strip.side * depth) / 2)),
    });
    for (const u of f.units) {
      const ring = sliceRing(u.slices, k, strip.side);
      const areaM2 = drawnArea(ring);
      const wall = u.slices.reduce((sum, s) => sum + (s.lit ? s.a1 - s.a0 : 0), u.slices[0].startWall + u.slices[u.slices.length - 1].endWall);
      // Leaning walls can take a little floor, so the size is read again from the walls as drawn.
      const use = useFor(u.kind);
      const sizes: readonly UnitSize[] = (use === 'apartments' ? program : PROGRAMS[use]).sizes;
      const kind = u.held !== undefined || areaM2 >= sizes.find((h) => h.kind === u.kind)!.minM2 * 0.98 ? u.kind : sizes.filter((h) => h.minM2 <= areaM2 && h.windowWallM <= wall).pop()?.kind;
      if (!kind) {
        addSpare(ring);
        continue;
      }
      areaFor.set(use, (areaFor.get(use) ?? 0) + areaM2);
      const shallowest = Math.min(...u.slices.map((s) => s.inner));
      const open = u.slices.filter((s) => s.inner === shallowest);
      const [a0, a1] = [open[0].a0, open[open.length - 1].a1];
      const deepest = open[Math.floor(open.length / 2)];
      const centre = pointOf(k.axis, (a0 + a1) / 2, lineOf(k, strip.side) + (strip.side * (deepest.inner + deepest.outer)) / 2);
      const label = plate.toMap(centre);
      if (isHome(kind)) homes.push({ kind, ring: toMap(ring), areaM2, windowWallM: wall, label, row, a0: u.slices[0].a0, a1: u.slices[u.slices.length - 1].a1, kept: u.held !== undefined });
      else {
        const floors = use === 'townhouses' ? TOWNHOUSE_FLOORS : 1;
        const [first, last] = [u.slices[0], u.slices[u.slices.length - 1]];
        const ways = [u.slices.some((s) => s.lit) && pointOf(k.axis, 0, strip.side), first.startWall > 0 && pointOf(k.axis, -1, 0), last.endWall > 0 && pointOf(k.axis, 1, 0)];
        premises.push({ kind, ring: toMap(ring), areaM2: areaM2 * floors, floors, frontageM: wall, facingDeg: ways.flatMap((w) => (w ? [plate.facingDeg(w)] : [])), label });
      }
      if (PROGRAMS[use].door === 'corridor') used.set(`${strip.corridor}|${strip.side}`, 1);
    }
    f.spare.forEach((s) => addSpare(sliceRing(s, k, strip.side)));
    // Floor buried behind deep homes still belongs to nobody.
    for (const part of [...f.units.map((u) => u.slices), ...f.spare]) {
      for (const run of runsOf(part)) if (run[0].inner > run[0].base + EPS) addSpare(sliceRing(run.map((s) => ({ ...s, inner: s.base, outer: s.inner })), k, strip.side));
    }
  }
  const areaM2 = plate.storeys.reduce((sum, column, i) => sum + column.reduce((n, s, j) => n + (s >= to || (from === 1 && s > 0) ? drawnArea(ringOf({ x0: plate.xs[i], x1: plate.xs[i + 1], y0: plate.ys[j], y1: plate.ys[j + 1] })) : 0), 0), 0);
  return {
    from,
    to,
    uses: [...areaFor].sort((a, b) => b[1] - a[1]).map(([use]) => use),
    homes,
    rows,
    premises,
    corridors: corridors.map((k) => toMap(ringOf(corridorRect(k)))),
    cores: cores.map((core) => {
      const { axis, side, line } = core.strip;
      const part = (a0: number, a1: number, depth: number) => toMap(ringOf(rectOf(axis, a0, a1, ...((side > 0 ? [line, line + depth] : [line - depth, line]) as [number, number]))));
      return {
        ring: part(core.a0, core.a1, core.depth),
        stair: part(core.a0, core.a0 + STAIR.widthM, STAIR.depthM),
        lifts: Array.from({ length: core.lifts }, (_, i) => part(core.a0 + STAIR.widthM + i * LIFT.widthM, core.a0 + STAIR.widthM + (i + 1) * LIFT.widthM, LIFT.depthM)),
      };
    }),
    lobbies: lobbies.map((l) => toMap(ringOf(coreRect(l)))),
    spare,
    wings: corridors.map((k, i) => {
      const rows = [1, -1].filter((s) => used.has(`${i}|${s}`)).length;
      const [c0, c1] = acrossOf(k.axis, k.wing);
      return { loading: rows === 2 ? 'double' : rows === 1 ? 'single' : 'none', depthM: c1 - c0, ring: toMap(ringOf(k.wing)) };
    }),
    areaM2,
    escapes,
  };
}

/**
 * Breaks a building into apartments, floor by floor: corridors first, then lifts and fire stairs that run straight down,
 * then homes in what is left. Nothing here changes the building. `blocks` can be tiers.
 */
export function planApartments(outline: Position[], blocks: Block[], heights: FloorHeights, layout: Layout = {}): ApartmentPlan {
  const plate = floorPlate(outline, blocks);
  if (!plate) return { kind: 'none', reason: NOT_SQUARE };
  const tops = [...new Set(blocks.map((b) => b.storeys))].sort((a, b) => b - a);
  const wanted = (layout.corridors ?? []).map(plate.fromMap);
  const pins: Pin[] = (layout.cores ?? []).map((c) => ({ at: plate.fromMap(c.at), lift: c.lift, landed: false }));
  const homes: Program = { ...PROGRAMS.apartments, sizes: sizesFor(layout) };
  const kept = (layout.kept ?? []).map(([p, q]): [Metres, Metres] => [plate.fromMap(p), plate.fromMap(q)]);
  const guide = corridorsOf(plate, 1);
  const levels: Level[] = [];
  for (const level of tops) levels.push({ level, corridors: corridorsOf(plate, level, guide, levels.flatMap((l) => l.corridors), wanted) });
  if (!levels.some((l) => l.corridors.length)) return { kind: 'none', reason: TOO_NARROW };

  const cores: Core[] = [];
  const solvedLevels = levels.map((here, index) => {
    const { level, corridors } = here;
    const { strips, left } = stripsOf(plate, level, corridors);
    const { joined } = walker(corridors);
    const stretches = new Map(strips.map((s) => [s, stretchesIn(s, corridors[s.corridor], kept)]));
    const fixed = [...cores];
    const filled = new Map<Strip, Filled>();
    const checks: (() => number)[] = [];
    /** Escape failures if this row were filled another way. */
    const checkRow = new Map<Strip, (f: Filled) => number>();
    let failed = 0;
    const seen = new Set<number>();
    corridors.forEach((_, start) => {
      if (seen.has(start)) return;
      const members = new Set(corridors.map((__, i) => i).filter((i) => joined(start, i)));
      members.forEach((m) => seen.add(m));
      const solved = solveGroup(plate, here, levels.slice(index + 1), strips, members, fixed, heights, tops[0], homes, pins, index === levels.length - 1, stretches);
      const mine = strips.filter((s) => members.has(s.corridor));
      failed += solved.failed;
      const others = solved.failed - solved.check(solved.filled);
      mine.forEach((s, i) => checkRow.set(s, (f) => solved.check(solved.filled.map((o, j) => (j === i ? f : o))) - solved.check(solved.filled)));
      checks.push(() => others + solved.check(mine.map((s) => filled.get(s)!)));
      cores.push(...solved.cores);
      mine.forEach((s, i) => filled.set(s, solved.filled[i]));
    });
    return { level, corridors, strips, left, filled, failed, checks, checkRow, stretches, cores: [...cores], from: (tops[index + 1] ?? 0) + 1 };
  });

  // With the stairs settled, the rows are filled again to come as close as they can to the mix asked for.
  const targets = targetsOf(layout)?.targets;
  const ways = new Map<Strip, Program>();
  if (targets) {
    const rows = solvedLevels.flatMap((l) =>
      l.strips.map((strip): MixStrip & { filled: Map<Strip, Filled>; strip: Strip } => {
        const { bays } = strip;
        return { strip, filled: l.filled, floors: l.level - l.from + 1, from: bays[0].a0, to: bays[bays.length - 1].a1, first: { filled: l.filled.get(strip)!, program: homes }, fill: (program) => fillRow(strip, l.corridors[strip.corridor], l.cores, program, l.stretches.get(strip)), areaOf: sliceArea, fails: l.checkRow.get(strip)! };
      }),
    );
    fitMix(rows, targets, homes, plainCost).forEach((way, i) => {
      rows[i].filled.set(rows[i].strip, way.filled);
      ways.set(rows[i].strip, way.program);
    });
    for (const l of solvedLevels) l.failed = l.checks.reduce((sum, check) => sum + check(), 0);
  }

  const floors: FloorPlan[] = [];
  const ranges: FloorRange[] = [];
  let ground: GroundFloor | null = null;
  solvedLevels.forEach(({ level, corridors, strips, left, filled, failed, cores: here, from, stretches }, index) => {
    const drawn: DrawnFloor = { program: homes, from, to: level, corridors, left, filled, cores: here, lobbies: [], escapes: failed === 0 };
    floors.push(drawFloor(plate, drawn));
    ranges.push({
      from: drawn.from,
      to: drawn.to,
      redraw: (from, to, useOf, lobbies) => {
        const refilled = new Map(strips.map((s) => {
          const k = corridors[s.corridor];
          const own = lobbies.filter((l) => onStrip(l, k, s.side));
          const plain = !own.length && s.bays.every((b) => useOf(b.block) === 'apartments');
          return [s, plain ? filled.get(s)! : fillByUse(s, k, [...drawn.cores, ...own], useOf, ways.get(s) ?? homes, stretches.get(s))];
        }));
        return drawFloor(plate, { ...drawn, from, to, filled: refilled, lobbies });
      },
    });
    if (index === levels.length - 1) ground = { lowestStoreys: level, plate, corridors, strips, cores: drawn.cores };
  });
  if (!floors.some((f) => f.homes.length)) return { kind: 'none', reason: 'No apartment fits here with a corridor, lift and stairs. Make the building longer or deeper.' };
  return { kind: 'ok', floors: floors.reverse(), ranges: ranges.reverse(), stairs: cores.length, lifts: cores.reduce((n, c) => n + c.lifts, 0), ground: ground!, cores: cores.map((c) => ({ at: plate.toMap(coreMiddle(c)), lift: c.lifts > 0 })), corridors: gripsOf(plate, solvedLevels), nextStair: nextStairOf(plate, solvedLevels), dropped: kept.filter((_, id) => !solvedLevels.some((l) => [...l.filled.values()].some((f) => f.units.some((u) => u.held === id)))).length };
}

interface Laid {
  level: number;
  corridors: Corridor[];
  strips: Strip[];
  filled: Map<Strip, Filled>;
  cores: Core[];
}

/** One grip for each corridor, from the top down. A corridor that carries on from the floors above moves with them. */
function gripsOf(plate: FloorPlate, levels: Laid[]): CorridorGrip[] {
  const seen: Corridor[] = [];
  return levels.flatMap(({ corridors, strips, filled }) =>
    corridors.flatMap((k, i): CorridorGrip[] => {
      if (seen.some((o) => o.axis === k.axis && Math.abs(o.c0 - k.c0) < 0.1 && Math.min(o.a1, k.a1) - Math.max(o.a0, k.a0) > 1)) return [];
      seen.push(k);
      const [lo, hi] = acrossOf(k.axis, k.wing);
      const along = alongOf(k.axis, k.wing);
      const middle = (along[0] + along[1]) / 2;
      const at = (c0: number, a = middle) => plate.toMap(pointOf(k.axis, a, c0 + CORRIDOR_M / 2));
      const full = ([-1, 1] as const).map((side) => strips.some((s) => s.corridor === i && s.side === side && filled.get(s)!.units.length > 0));
      return [
        {
          at: at(k.c0, Math.max(k.a0, Math.min(k.a1, middle))),
          sidesDeg: [plate.facingDeg(pointOf(k.axis, 0, -1)), plate.facingDeg(pointOf(k.axis, 0, 1))],
          loading: full[0] && full[1] ? 'double' : full[0] || full[1] ? 'single' : 'none',
          homesOn: full[0] === full[1] ? null : full[0] ? 0 : 1,
          depthM: hi - lo,
          middle: hi - lo >= DOUBLE_LOADED_M - EPS ? at((lo + hi - CORRIDOR_M) / 2) : null,
          oneSide: [at(hi - CORRIDOR_M), at(lo)],
          chosen: k.chosen,
        },
      ];
    }),
  );
}

function nextStairOf(plate: FloorPlate, levels: Laid[]): Position | null {
  let worst = -1;
  let best: Stop | null = null;
  let where: Corridor | null = null;
  for (const { level, corridors, strips, cores } of levels) {
    if (level === 1) continue;
    const { distance } = walker(corridors);
    const stairs = cores.flatMap((c) => {
      const s = strips.find((m) => onStrip(c, corridors[m.corridor], m.side) && c.a1 > corridors[m.corridor].a0 && c.a0 < corridors[m.corridor].a1);
      return s ? [{ corridor: s.corridor, a: c.a0 + STAIR.widthM / 2 }] : [];
    });
    const samples: Stop[] = [];
    corridors.forEach((k, corridor) => {
      const n = Math.max(1, Math.ceil((k.a1 - k.a0) / 2));
      for (let i = 0; i <= n; i++) {
        samples.push({ corridor, a: k.a0 + ((k.a1 - k.a0) * i) / n });
      }
    });
    const now = Math.max(...samples.map((p) => escapeM(p, stairs, distance)));
    if (now <= worst) continue;
    worst = now;
    const longest = (at: Stop) => {
      const all = [...stairs, at];
      return Math.max(...samples.map((p) => escapeM(p, all, distance))) + 100 * badSpacing(all, distance);
    };
    best = samples.map((p) => ({ p, m: longest(p) })).reduce((x, y) => (y.m < x.m ? y : x)).p;
    where = corridors[best.corridor];
  }
  return best && where && plate.toMap(pointOf(where.axis, best.a, (where.c0 + where.c1) / 2));
}
