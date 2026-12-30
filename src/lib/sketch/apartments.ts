import type { Position } from '../geo';
import { CORRIDOR_M, DOUBLE_LOADED_M, LIFT, PROGRAMS, SINGLE_LOADED_M, STAIR, TOWNHOUSE_FLOORS, type FloorUse, type HomeKind, type PremisesKind, type Program, type UnitSize } from './apartmentRules';
import type { Block } from './blocks';
import { signedAreaM } from './clip';
import { EPS, acrossOf, alongOf, areaOf, corridorRect, overlap, pointOf, rectOf, type Corridor, type Rect } from './corridors';
import type { FloorHeights } from './floors';
import { floorPlate, type FloorPlate } from './floorPlate';
import { sizesFor, targetsOf, type CorePin, type Layout } from './layout';
import { frontOf, type Front } from './fronts';
import { fitMix, type MixStrip } from './mix';
import { corridorsOn, groupsOf, likelyNetworks, withPlaced, type Network } from './network';
import type { Metres } from './projection';
import { COST, coreRect, crossVentilated, crossedBy, emptyBlocks, fillByUse, fillRow, isHome, lineOf, onStrip, plainCost, sliceArea, sliceWall, slicesOf, stretchOf, stretchesIn, stripsOf, ventShort, type Core, type Filled, type Slice, type Stretch, type Strip, type UnitKind } from './rows';
import { planStairHomes } from './stairHomes';
import { EFFORT, apart, badSpacing, coreMiddle, doorsOf, escapeM, solveGroup, walker, type Effort, type Level, type Pin, type Stop } from './stairs';

export interface Home {
  /** Its number in the building. No two plans share one. */
  number: number;
  kind: HomeKind;
  ring: Position[];
  areaM2: number;
  /** Outside wall it has for windows. */
  windowWallM: number;
  front: Front | null;
  label: Position;
  /** Which of the floor's rows it is in, and where along it. */
  row: number;
  a0: number;
  a1: number;
  /** Outside walls facing two ways, so air can cross it. */
  crossVentilated: boolean;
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
  number: number;
  kind: PremisesKind;
  ring: Position[];
  /** On all its floors. */
  areaM2: number;
  floors: number;
  frontageM: number;
  front: Front | null;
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
  /** Not a wing: a short corridor that joins two others. */
  link: boolean;
  /** One of two corridors down the same wing. */
  twin: boolean;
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
  /** In the order of `wings`, then any pieces cut off where one crosses another. */
  corridors: Position[][];
  cores: CorePlan[];
  /** Ways in from the side of the building, on the ground floor. */
  lobbies: Position[][];
  /** Rooms with no window but a door to the corridor. `ring` is the biggest part, for a label. */
  stores: { ring: Position[]; label: Position; areaM2: number }[];
  /** Floor no home can use: too far from a window, or too small. */
  spare: { ring: Position[]; areaM2: number; storage: boolean }[];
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
  /** One of two down the same wing, so it has no side to choose. */
  twin: boolean;
}
export type ApartmentPlan =
  | {
      kind: 'ok';
      /** Homes open off corridors, or are grouped round stairs with none. */
      access: 'corridor' | 'stairs';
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

export const NOT_SQUARE = 'Parti can only lay out apartments where the walls are close to square. This outline has curved or slanted walls. Straight wings that meet at an angle are fine.';
const SKEWED_OPENING = 'A courtyard or notch sits at an angle to the wing it is in, so Parti can’t lay out the homes round it. Move it to another wing or remove it.';
export const BENT_STAIRS = 'Homes around stairs need wings that meet square. Choose homes off a corridor for this shape.';
const NO_FIT = 'No apartment fits here with a corridor, lift and stairs. Make the building longer or deeper.';
export const TOO_NARROW = `Too narrow for apartments off a corridor. It needs to be at least ${SINGLE_LOADED_M.toFixed(1)} m deep.`;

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

const useFor = (kind: UnitKind) => (Object.keys(PROGRAMS) as FloorUse[]).find((use) => PROGRAMS[use].sizes.some((s) => s.kind === kind))!;

interface DrawnFloor {
  /** Home sizes, with the person's own smallest areas. */
  program: Program;
  from: number;
  to: number;
  corridors: Corridor[];
  filled: Map<Strip, Filled>;
  cores: Core[];
  lobbies: Core[];
  escapes: boolean;
}

const total = <T>(list: T[], of: (t: T) => number) => list.reduce((sum, t) => sum + of(t), 0);

/** A piece of leftover floor this big, with a door to the corridor, is worth using as storage. */
const MIN_STORAGE_M2 = 4;
const TOUCH_M = 0.02;
/** How far two rectangles run side by side. */
function sharedEdge(p: Rect, q: Rect): number {
  const [x, y] = [Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0), Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0)];
  return x > -TOUCH_M && y > -TOUCH_M ? Math.max(x, y) : 0;
}

/** What is left of a rectangle with others taken out of it, in rectangles. */
function minus(r: Rect, used: Rect[]): Rect[] {
  if (r.x1 - r.x0 < TOUCH_M || r.y1 - r.y0 < TOUCH_M) return [];
  const i = used.findIndex((u) => overlap(u, r) > EPS);
  if (i < 0) return [r];
  const u = used[i];
  const [x0, x1, y0, y1] = [Math.max(r.x0, u.x0), Math.min(r.x1, u.x1), Math.max(r.y0, u.y0), Math.min(r.y1, u.y1)];
  return [{ ...r, x1: x0 }, { ...r, x0: x1 }, { x0, x1, y0: r.y0, y1: y0 }, { x0, x1, y0: y1, y1: r.y1 }].flatMap((part) => minus(part, used.slice(i + 1)));
}

/** Whatever is left of a floor. `region` is the storeroom a piece belongs to, if it is one. Worked out from what is used, so nothing can go missing or be counted twice. */
function spareOf(plate: FloorPlate, level: number, used: Rect[], corridors: Corridor[]): { rect: Rect; region: number | null }[] {
  const free = plate.storeys.flatMap((column, i) => column.flatMap((s, j) => (s >= level ? minus({ x0: plate.xs[i], x1: plate.xs[i + 1], y0: plate.ys[j], y1: plate.ys[j + 1] }, used) : [])));
  const region = free.map((_, i) => i);
  for (let grew = true; grew; ) {
    grew = false;
    for (let i = 0; i < free.length; i++) for (let j = 0; j < i; j++) if (region[i] !== region[j] && sharedEdge(free[i], free[j]) > 0.5) [region[i], region[j], grew] = [Math.min(region[i], region[j]), Math.min(region[i], region[j]), true];
  }
  const storage = new Set([...new Set(region)].filter((id) => {
    const mine = free.filter((_, i) => region[i] === id);
    return total(mine, areaOf) >= MIN_STORAGE_M2 && mine.some((r) => corridors.some((k) => sharedEdge(r, corridorRect(k)) >= 0.9));
  }));
  return free.flatMap((rect, i) => (areaOf(rect) > 0.01 ? [{ rect, region: storage.has(region[i]) ? region[i] : null }] : []));
}

/** Puts one floor's plan back on the map, with walls where they were drawn. */
function drawFloor(plate: FloorPlate, { program, from, to, corridors, filled, cores, lobbies, escapes }: DrawnFloor): FloorPlan {
  const toMap = plate.drawnOnMap;
  const drawnArea = (ring: Metres[]) => Math.abs(signedAreaM(plate.toDrawn(ring)));
  const homes: Home[] = [];
  const rows: Row[] = [];
  const premises: Premises[] = [];
  const areaFor = new Map<FloorUse, number>();
  /** Everything built or let on this floor. What is left of the plate is spare. */
  const used: Rect[] = [...corridors.map(corridorRect), ...cores.map(coreRect), ...lobbies.map(coreRect)];
  const homesOn = new Set<string>();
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
      const wall = u.slices.reduce((sum, s) => sum + sliceWall(s), u.slices[0].startWall + u.slices[u.slices.length - 1].endWall);
      // Leaning walls can take a little floor, so the size is read again from the walls as drawn.
      const use = useFor(u.kind);
      const sizes: readonly UnitSize[] = (use === 'apartments' ? program : PROGRAMS[use]).sizes;
      const kind = u.held !== undefined || areaM2 >= sizes.find((h) => h.kind === u.kind)!.minM2 * 0.98 ? u.kind : sizes.filter((h) => h.minM2 <= areaM2 && h.windowWallM <= wall).pop()?.kind;
      if (!kind) continue;
      for (const s of u.slices) used.push(rectOf(k.axis, s.a0, s.a1, ...((strip.side > 0 ? [k.c1 + s.inner, k.c1 + s.outer] : [k.c0 - s.outer, k.c0 - s.inner]) as [number, number])));
      areaFor.set(use, (areaFor.get(use) ?? 0) + areaM2);
      // The label goes in the biggest room, not in a hall or behind a stair.
      const open = runsOf(u.slices).reduce((best, run) => (total(run, sliceArea) > total(best, sliceArea) ? run : best));
      const [a0, a1] = [open[0].a0, open[open.length - 1].a1];
      const deepest = open[Math.floor(open.length / 2)];
      const centre = pointOf(k.axis, (a0 + a1) / 2, lineOf(k, strip.side) + (strip.side * (deepest.inner + deepest.outer)) / 2);
      const label = plate.toMap(centre);
      const front = frontOf(plate, to, ring, k.axis);
      if (isHome(kind)) homes.push({ number: 0, kind, ring: toMap(ring), areaM2, windowWallM: wall, front, label, row, a0: u.slices[0].a0, a1: u.slices[u.slices.length - 1].a1, crossVentilated: crossVentilated(u.slices), kept: u.held !== undefined });
      else {
        const floors = use === 'townhouses' ? TOWNHOUSE_FLOORS : 1;
        const [first, last] = [u.slices[0], u.slices[u.slices.length - 1]];
        const ways = [u.slices.some((s) => s.lit) && pointOf(k.axis, 0, strip.side), first.startWall > 0 && pointOf(k.axis, -1, 0), last.endWall > 0 && pointOf(k.axis, 1, 0)];
        premises.push({ number: 0, kind, ring: toMap(ring), areaM2: areaM2 * floors, floors, frontageM: wall, front, facingDeg: ways.flatMap((w) => (w ? [plate.facingDeg(w, centre)] : [])), label });
      }
      if (PROGRAMS[use].door === 'corridor') homesOn.add(`${strip.corridor}|${strip.side}`);
    }
  }
  // Where two corridors cross, the first has the crossing.
  const halls = corridors.map((k, i) => {
    const parts = minus(corridorRect(k), corridors.slice(0, i).map(corridorRect)).sort((a, b) => areaOf(b) - areaOf(a));
    return parts.length ? parts : [corridorRect(k)];
  });
  const spare = spareOf(plate, to, used, corridors);
  const areaM2 = plate.storeys.reduce((sum, column, i) => sum + column.reduce((n, s, j) => n + (s >= to || (from === 1 && s > 0) ? drawnArea(ringOf({ x0: plate.xs[i], x1: plate.xs[i + 1], y0: plate.ys[j], y1: plate.ys[j + 1] })) : 0), 0), 0);
  return {
    from,
    to,
    uses: [...areaFor].sort((a, b) => b[1] - a[1]).map(([use]) => use),
    homes,
    rows,
    premises,
    corridors: [...halls.map(([main]) => main), ...halls.flatMap(([, ...rest]) => rest)].map((r) => toMap(ringOf(r))),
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
    spare: spare.map(({ rect, region }) => ({ ring: toMap(ringOf(rect)), areaM2: drawnArea(ringOf(rect)), storage: region !== null })),
    stores: [...new Set(spare.flatMap((s) => s.region ?? []))].map((id) => {
      const parts = spare.filter((s) => s.region === id).map((s) => s.rect);
      const { x0, x1, y0, y1 } = parts.reduce((a, b) => (areaOf(b) > areaOf(a) ? b : a));
      return { ring: toMap(ringOf({ x0, x1, y0, y1 })), label: plate.toMap([(x0 + x1) / 2, (y0 + y1) / 2]), areaM2: total(parts, (r) => drawnArea(ringOf(r))) };
    }),
    wings: corridors.map((k, i) => {
      const rows = [1, -1].filter((s) => homesOn.has(`${i}|${s}`)).length;
      const [c0, c1] = acrossOf(k.axis, k.wing);
      return { link: k.link, twin: k.twin, loading: rows === 2 ? 'double' : rows === 1 ? 'single' : 'none', depthM: c1 - c0, ring: toMap(ringOf(k.wing)) };
    }),
    areaM2,
    escapes,
  };
}

/** Numbers every home, shop and office from the ground up, so two parts of a building never show the same one. */
export function numbered(floors: FloorPlan[]): FloorPlan[] {
  let n = 0;
  return floors.map((f) => ({ ...f, homes: f.homes.map((h) => ({ ...h, number: ++n })), premises: f.premises.map((p) => ({ ...p, number: ++n })) }));
}

interface Solving {
  plate: FloorPlate;
  tops: number[];
  heights: FloorHeights;
  homes: Program;
  pins: Pin[];
  kept: [Metres, Metres][];
  /** Rows already filled for these homes, by shape. */
  rows: Map<string, Filled>;
}

/** Floors that share a plan, laid out. */
interface Laid {
  from: number;
  level: number;
  corridors: Corridor[];
  strips: Strip[];
  /** Floor no corridor serves. */
  left: Rect[];
  filled: Map<Strip, Filled>;
  /** Front doors too far from a stair, and stairs badly placed. */
  failed: number;
  /** Blocks with no homes on these floors. */
  empty: number;
  /** Counts them again after rows are refilled. */
  checks: (() => number)[];
  /** How many more there would be if this row were filled another way. */
  checkRow: Map<Strip, (f: Filled) => number>;
  stretches: Map<Strip, Stretch[]>;
  cores: Core[];
}

/** Stairs, lifts and homes for one set of corridors, from the tallest floors down. */
function solve({ plate, tops, heights, homes, pins, kept, rows }: Solving, net: Network, effort: Effort): Laid[] {
  const levels: Level[] = corridorsOn(plate, tops, net).map((corridors, i) => ({ level: tops[i], corridors }));
  const cores: Core[] = [];
  const layOut = (index: number): Laid => {
    const { level, corridors } = levels[index];
    const { strips, left } = stripsOf(plate, level, corridors, net.strict);
    const stretches = new Map(strips.map((s) => [s, stretchesIn(s, corridors[s.corridor], kept)]));
    const fixed = [...cores];
    const filled = new Map<Strip, Filled>();
    const checks: (() => number)[] = [];
    const checkRow = new Map<Strip, (f: Filled) => number>();
    let failed = 0;
    const group = groupsOf(corridors);
    for (const id of new Set(group)) {
      const members = new Set(corridors.map((_, i) => i).filter((i) => group[i] === id));
      const solved = solveGroup(plate, levels[index], levels.slice(index + 1), strips, members, fixed, heights, tops[0], homes, pins, index === levels.length - 1, stretches, effort, rows);
      // Homes nobody can reach by lift and stair are not homes. That part is left out, which counts against these corridors.
      if (level > 1 && ![...fixed, ...solved.cores].some((c) => c.lifts > 0 && doorsOf(c, corridors).some((d) => members.has(d.corridor)))) {
        cores.length = fixed.length;
        levels[index] = { level, corridors: corridors.filter((_, i) => !members.has(i)) };
        return layOut(index);
      }
      const mine = strips.filter((s) => members.has(s.corridor));
      failed += solved.failed;
      const others = solved.failed - solved.check(solved.filled);
      mine.forEach((s, i) => checkRow.set(s, (f) => solved.check(solved.filled.map((o, j) => (j === i ? f : o))) - solved.check(solved.filled)));
      checks.push(() => others + solved.check(mine.map((s) => filled.get(s)!)));
      cores.push(...solved.cores);
      mine.forEach((s, i) => filled.set(s, solved.filled[i]));
    }
    // A stair from above that no corridor here reaches is no way out.
    failed += fixed.filter((c) => !doorsOf(c, corridors).length).length;
    return { level, corridors, strips, left, filled, failed, empty: emptyBlocks(plate, level, strips.map((strip) => ({ strip, homes: filled.get(strip)!.units.length > 0 }))), checks, checkRow, stretches, cores: [...cores], from: (tops[index + 1] ?? 0) + 1 };
  };
  return levels.map((_, index) => layOut(index));
}

/** Floor lost on every storey, with a stiff price for escape paths that are too long. */
const wasteOf = (levels: Laid[]) =>
  total(levels, (l) => (l.level - l.from + 1) * (COST.spare * (total(l.left, areaOf) + total(l.corridors, (k) => areaOf(corridorRect(k))) + total(l.cores, (c) => areaOf(coreRect(c)))) + total([...l.filled.values()], (f) => f.cost) + COST.crossed * total(l.strips, crossedBy) + COST.oneSided * ventShort(l.filled.values())) + COST.failedDoor * l.failed + COST.emptyBlock * l.empty);

const REMEMBERED = 400;
const picks = new Map<string, Network | null>();

/** The best corridors for the building itself, with the plain layout on them if it was worked out just now. The person's own changes start from these, so nothing jumps when a stair is dragged. */
function networkFor(plate: FloorPlate, tops: number[], heights: FloorHeights, effort: Effort): { net: Network | null; plain?: Laid[] } {
  const mm = (v: number) => Math.round(v * 1000);
  const key = JSON.stringify([plate.xs.map(mm), plate.ys.map(mm), plate.storeys, plate.owner.map((c) => c.map((o) => o?.path)), Math.round(plate.facingDeg([1, 0])), plate.bends, heights, effort]);
  const known = picks.get(key);
  if (known !== undefined) return { net: known };
  const plain: Solving = { plate, tops, heights, homes: PROGRAMS.apartments, pins: [], kept: [], rows: new Map() };
  const likely = likelyNetworks(plate, tops, effort.finalists + effort.reserves);
  const clean = (levels: Laid[]) => levels.every((l) => l.failed + l.empty === 0);
  const drafts: { net: Network; waste: number }[] = [];
  let found = false;
  for (const [i, net] of likely.entries()) {
    // Past the first few, only while none has homes in every block and every door near a stair.
    if (i >= effort.finalists && found) break;
    const levels = solve(plain, net, EFFORT.draft);
    found ||= clean(levels);
    drafts.push({ net, waste: wasteOf(levels) });
  }
  const finalists = drafts.sort((a, b) => a.waste - b.waste).slice(0, effort.finalists);
  let best: Network | null = null;
  let laid: Laid[] | undefined;
  let least = Infinity;
  for (const { net } of finalists) {
    const levels = solve(plain, net, effort);
    const waste = wasteOf(levels);
    if (waste < least - EPS) [best, least, laid] = [net, waste, levels];
    // The first clean one will do. Otherwise the rest get a proper look too.
    if (clean(levels)) break;
  }
  if (picks.size >= REMEMBERED) picks.delete(picks.keys().next().value!);
  picks.set(key, best);
  return { net: best, plain: laid };
}

/**
 * Breaks a building into apartments. The corridors are planned for the whole building at once: many sets are tried, and
 * the one that wastes least floor across every storey wins. Then lifts and fire stairs that run straight down, then homes
 * in what is left. Nothing here changes the building. `blocks` can be tiers, and `cutouts` are courtyards and notches. A draft is quicker and a little less tight.
 */
export function planApartments(outline: Position[], blocks: Block[], heights: FloorHeights, layout: Layout = {}, effort: Effort = EFFORT.full, cutouts: Position[][] = []): ApartmentPlan {
  const plate = floorPlate(outline, blocks, cutouts, true);
  if (!plate) return { kind: 'none', reason: cutouts.length && floorPlate(outline, [{ path: '', ring: outline, storeys: 1 }], [], true) ? SKEWED_OPENING : NOT_SQUARE };
  const tops = [...new Set(blocks.map((b) => b.storeys))].sort((a, b) => b - a);
  const homes: Program = { ...PROGRAMS.apartments, sizes: sizesFor(layout) };
  if (layout.access === 'stairs') {
    if (plate.bends.length) return { kind: 'none', reason: BENT_STAIRS };
    const plan = planStairHomes(plate, tops, heights, homes, targetsOf(layout)?.targets);
    return plan.kind === 'ok' ? { ...plan, floors: numbered(plan.floors) } : plan;
  }
  const pins: Pin[] = (layout.cores ?? []).map((c) => ({ at: plate.fromMap(c.at), lift: c.lift, to: c.to !== undefined && tops.includes(c.to) ? c.to : Infinity, landed: false }));
  const kept = (layout.kept ?? []).map(([p, q]): [Metres, Metres] => [plate.fromMap(p), plate.fromMap(q)]);
  const { net, plain } = networkFor(plate, tops, heights, effort);
  if (!net) return { kind: 'none', reason: TOO_NARROW };
  const untouched = !layout.cores && !layout.corridors && !layout.kept && !layout.minM2;
  const solvedLevels = (untouched && plain) || solve({ plate, tops, heights, homes, pins, kept, rows: new Map() }, layout.corridors ? withPlaced(net, layout.corridors.map(plate.fromMap)) : net, effort);
  if (!solvedLevels.some((l) => l.corridors.length)) return { kind: 'none', reason: NO_FIT };
  const { cores } = solvedLevels[solvedLevels.length - 1];
  /** The highest floor a stair reaches. */
  const topOfCore = (c: Core) => solvedLevels.find((l) => l.cores.includes(c))!.level;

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
  solvedLevels.forEach(({ level, corridors, strips, filled, failed, cores: here, from, stretches }, index) => {
    const drawn: DrawnFloor = { program: homes, from, to: level, corridors, filled, cores: here, lobbies: [], escapes: failed === 0 };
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
    if (index === solvedLevels.length - 1) ground = { lowestStoreys: level, plate, corridors, strips, cores: drawn.cores };
  });
  if (!floors.some((f) => f.homes.length)) return { kind: 'none', reason: NO_FIT };
  return { kind: 'ok', access: 'corridor', floors: numbered(floors.reverse()), ranges: ranges.reverse(), stairs: cores.length, lifts: cores.reduce((n, c) => n + c.lifts, 0), ground: ground!, cores: cores.map((c) => ({ at: plate.toMap(coreMiddle(c)), lift: c.lifts > 0, to: topOfCore(c) })), corridors: gripsOf(plate, solvedLevels), nextStair: nextStairOf(plate, solvedLevels), dropped: kept.filter((_, id) => !solvedLevels.some((l) => [...l.filled.values()].some((f) => f.units.some((u) => u.held === id)))).length };
}

/** One grip for each corridor, from the top down. A corridor that carries on from the floors above moves with them. */
function gripsOf(plate: FloorPlate, levels: Laid[]): CorridorGrip[] {
  const seen: Corridor[] = [];
  return levels.flatMap(({ corridors, strips, filled }) =>
    corridors.flatMap((k, i): CorridorGrip[] => {
      if (k.link || seen.some((o) => o.axis === k.axis && Math.abs(o.c0 - k.c0) < 0.1 && Math.min(o.a1, k.a1) - Math.max(o.a0, k.a0) > 1)) return [];
      seen.push(k);
      const [lo, hi] = acrossOf(k.axis, k.wing);
      const along = alongOf(k.axis, k.wing);
      const middle = (along[0] + along[1]) / 2;
      const at = (c0: number, a = middle) => plate.toMap(pointOf(k.axis, a, c0 + CORRIDOR_M / 2));
      const grip = pointOf(k.axis, Math.max(k.a0, Math.min(k.a1, middle)), k.c0 + CORRIDOR_M / 2);
      const full = ([-1, 1] as const).map((side) => strips.some((s) => s.corridor === i && s.side === side && filled.get(s)!.units.length > 0));
      return [
        {
          at: plate.toMap(grip),
          sidesDeg: [plate.facingDeg(pointOf(k.axis, 0, -1), grip), plate.facingDeg(pointOf(k.axis, 0, 1), grip)],
          loading: full[0] && full[1] ? 'double' : full[0] || full[1] ? 'single' : 'none',
          homesOn: full[0] === full[1] ? null : full[0] ? 0 : 1,
          depthM: hi - lo,
          middle: !k.twin && hi - lo >= DOUBLE_LOADED_M - EPS ? at((lo + hi - CORRIDOR_M) / 2) : null,
          oneSide: [at(hi - CORRIDOR_M), at(lo)],
          chosen: k.chosen,
          twin: k.twin,
        },
      ];
    }),
  );
}

function nextStairOf(plate: FloorPlate, levels: Laid[]): Position | null {
  let worst = -1;
  let best: Stop | null = null;
  let where: Corridor | null = null;
  for (const { level, corridors, cores } of levels) {
    if (level === 1) continue;
    const { distance } = walker(corridors);
    const stairs = cores.map((c) => doorsOf(c, corridors)).filter((d) => d.length);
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
      const all = [...stairs, [at]];
      return Math.max(...samples.map((p) => escapeM(p, all, distance))) + 100 * badSpacing(all, (a, b) => apart(a, b, distance));
    };
    best = samples.map((p) => ({ p, m: longest(p) })).reduce((x, y) => (y.m < x.m ? y : x)).p;
    where = corridors[best.corridor];
  }
  return best && where && plate.toMap(pointOf(where.axis, best.a, (where.c0 + where.c1) / 2));
}
