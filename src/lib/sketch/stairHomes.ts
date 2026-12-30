/**
 * Homes grouped round stairs, with no corridor. Each stair and lift has a small landing. A home runs from front to back at
 * each end of the landing, and one or two more face out across from the stair.
 */
import type { Position } from '../geo';
import { CORRIDOR_M, CROSS_VENTILATION, EGRESS, HOME_SIZES, LIFT, LOBBY_M, PROGRAMS, STAIR, STAIR_WING, liftsFor, type FloorUse, type Program, type UnitSize } from './apartmentRules';
import type { ApartmentPlan, FloorPlan, FloorRange, Home, Premises, Row } from './apartments';
import { signedAreaM } from './clip';
import { EPS, areaOf, overlap, pointOf, rectOf, type Axis, type Corridor, type Rect } from './corridors';
import { topOf, type FloorHeights } from './floors';
import { storeysAt, type FloorPlate } from './floorPlate';
import type { Targets } from './layout';
import type { Metres } from './projection';
import { frontOf } from './fronts';
import { COST, MAX_DARK_SHARE, coreRect, isHome, plainCost, sizeCost, sorted, type Core, type Strip, type UnitKind } from './rows';

const STEP_M = 0.5;
/** Any narrower and a home beside the stair gets a slot, not a room, so the stair takes it. */
const MIN_NOOK_M = 1;
const MAX_NOOK_M = 5.5;
const MIN_END_HOME_M = 3;
const MAX_END_HOME_M = 12;
/** A window lights a home this far in. */
const LIGHT_M = PROGRAMS.apartments.maxDepthM;
const MIN_OPENING_M = 1;
const PROBE_M = 0.1;
const MAX_CUTS = 60;
const WAY_IN_COST = 40;
const MIX_ROUNDS = 5;

const wings = `${STAIR_WING.minM.toFixed(1)} to ${STAIR_WING.maxM} m deep`;
export const STAIR_WINGS_ONLY = `Homes around stairs need square wings ${wings}, each at least 12 m long. Make the wings slimmer, or use a corridor.`;
export const STAIR_SPLIT = `${STAIR_WINGS_ONLY} This building is split, so a block may be too short: tap Split, then Auto, to cut it to suit.`;
export const STAIR_TOO_TALL = `Homes around stairs have one stair each, so they only work while the top floor is no more than ${EGRESS.twoStairsAboveM} m up. Use a corridor for a taller building.`;
export const STAIR_STEPPED = 'Homes around stairs need every floor of a block to have the same outline. Take off the step-back, or use a corridor.';
export const STAIR_LOW = 'Homes around stairs need at least 2 storeys.';

/** The lengths of outside wall a home has, one for each way it faces. */
type Faces = number[];
const BEDS = { studio: 0, one: 1, two: 2, three: 3 } as const;
const BED_WALL_M = HOME_SIZES[1].windowWallM - HOME_SIZES[0].windowWallM;

/** Whether the living room and every bedroom can each have a window, with no room split between two walls. */
export function canLight(size: UnitSize, faces: Faces): boolean {
  if (!isHome(size.kind)) return faces.reduce((sum, f) => sum + f, 0) >= size.windowWallM - EPS;
  const beds = BEDS[size.kind];
  const living = size.windowWallM - beds * BED_WALL_M;
  const bedsOn = (m: number) => Math.floor((m + EPS) / BED_WALL_M);
  const all = faces.reduce((sum, f) => sum + bedsOn(f), 0);
  return faces.some((f) => f >= living - EPS && all - bedsOn(f) + bedsOn(f - living) >= beds);
}

/** The kind of home, shop or office that suits this much floor and these outside walls best. */
function kindFor({ sizes, kindCost = plainCost }: Program, area: number, faces: Faces): { size: UnitSize; cost: number } | null {
  let best: { size: UnitSize; cost: number } | null = null;
  for (const size of sizes) {
    const cost = sizeCost(size, area) + kindCost(size.kind, 0);
    if (cost < (best?.cost ?? Infinity) && canLight(size, faces)) best = { size, cost };
  }
  return best;
}

/** Air crosses between openings in two different walls. */
const airCrosses = (openings: Metres[]) => openings.some((p, i) => openings.slice(0, i).some((q) => {
  const path = Math.hypot(p[0] - q[0], p[1] - q[1]);
  return path >= CROSS_VENTILATION.minM - EPS && path <= CROSS_VENTILATION.maxM + EPS;
}));

/** One straight wing. `a` runs along it, `c` across. */
interface Bar {
  axis: Axis;
  a0: number;
  a1: number;
  c0: number;
  c1: number;
}
/** One stair with its landing and homes. */
interface Group {
  landing: Corridor;
  core: Core;
  homes: Rect[][];
  strips: Omit<Strip, 'corridor'>[];
  path: string;
  storeys: number;
}
const rectIn = ({ axis }: Bar, a0: number, a1: number, c0: number, c1: number) => rectOf(axis, a0, a1, c0, c1);

/** Ways to cut a block into straight wings. */
function cutsOf(cells: Rect[]): Rect[][] {
  const found: Rect[][] = [];
  const visit = (free: Rect[], taken: Rect[]) => {
    if (found.length >= MAX_CUTS) return;
    if (!free.length) return void found.push(taken);
    const first = free.reduce((best, r) => (r.y0 < best.y0 - EPS || (r.y0 < best.y0 + EPS && r.x0 < best.x0) ? r : best));
    for (const x1 of sorted(free.map((r) => r.x1).filter((v) => v > first.x0 + EPS)))
      for (const y1 of sorted(free.map((r) => r.y1).filter((v) => v > first.y0 + EPS))) {
        const rect = { x0: first.x0, y0: first.y0, x1, y1 };
        const [slim, long] = [Math.min(x1 - rect.x0, y1 - rect.y0), Math.max(x1 - rect.x0, y1 - rect.y0)];
        if (slim < STAIR_WING.minM - EPS || long > 400 || slim > STAIR_WING.maxM + EPS) continue;
        const inside = free.filter((r) => overlap(r, rect) > EPS);
        if (Math.abs(inside.reduce((sum, r) => sum + areaOf(r), 0) - areaOf(rect)) > 1e-3) continue;
        visit(free.filter((r) => !inside.includes(r)), [...taken, rect]);
      }
  };
  visit(cells, []);
  return found;
}

const barsFor = (r: Rect): Bar[] => {
  const bars: Bar[] = [{ axis: 0, a0: r.x0, a1: r.x1, c0: r.y0, c1: r.y1 }, { axis: 1, a0: r.y0, a1: r.y1, c0: r.x0, c1: r.x1 }];
  return bars.filter((b) => b.c1 - b.c0 >= STAIR_WING.minM - EPS && b.c1 - b.c0 <= STAIR_WING.maxM + EPS);
};

const outsideAt = (plate: FloorPlate, p: Metres) => storeysAt(plate, p) === 0;

/** Lengths of outside wall round some rectangles, and an opening in the middle of each: one for each way they face. */
function facesOf(plate: FloorPlate, rects: Rect[]): { faces: Faces; openings: Metres[]; ways: Metres[] } {
  const out: { length: number; at: Metres; way: Metres }[] = [];
  for (const way of [[0, -1], [0, 1], [-1, 0], [1, 0]] as Metres[]) {
    let [length, x, y] = [0, 0, 0];
    for (const r of rects) {
      const flat = way[0] === 0;
      const at = flat ? (way[1] < 0 ? r.y0 : r.y1) : way[0] < 0 ? r.x0 : r.x1;
      const [from, to] = flat ? [r.x0, r.x1] : [r.y0, r.y1];
      const marks = sorted([from, to, ...(flat ? plate.xs : plate.ys).filter((v) => v > from && v < to)]);
      for (let i = 1; i < marks.length; i++) {
        const middle = (marks[i - 1] + marks[i]) / 2;
        const p: Metres = flat ? [middle, at] : [at, middle];
        if (!outsideAt(plate, [p[0] + way[0] * PROBE_M, p[1] + way[1] * PROBE_M])) continue;
        const m = marks[i] - marks[i - 1];
        [length, x, y] = [length + m, x + p[0] * m, y + p[1] * m];
      }
    }
    if (length > EPS) out.push({ length, at: [x / length, y / length], way });
  }
  return { faces: out.map((o) => o.length), openings: out.filter((o) => o.length >= MIN_OPENING_M - EPS).map((o) => o.at), ways: out.map((o) => o.way) };
}

/** The best run of stairs and homes along a wing, or null when none fits. */
function fillBar(plate: FloorPlate, bar: Bar, lifts: number, program: Program): { cost: number; groups: Omit<Group, 'path' | 'storeys'>[] } | null {
  const { axis, a0, a1, c0, c1 } = bar;
  const depth = c1 - c0;
  const coreM = STAIR.widthM + lifts * LIFT.widthM;
  const n = Math.round((a1 - a0) / STEP_M);
  if (n < 1) return null;
  const step = (a1 - a0) / n;
  const at = (i: number) => (i === n ? a1 : a0 + i * step);
  const across = depth - STAIR.depthM - CORRIDOR_M;

  // Which stretches of each long side are outside walls.
  const lines = sorted([a0, a1, ...(axis === 0 ? plate.xs : plate.ys).filter((v) => v > a0 && v < a1)]);
  const pieces = lines.slice(1).map((to, i) => {
    const middle = (lines[i] + to) / 2;
    return { from: lines[i], to, lit: [outsideAt(plate, pointOf(axis, middle, c0 - PROBE_M)), outsideAt(plate, pointOf(axis, middle, c1 + PROBE_M))] as const };
  });
  const litOn = (face: 0 | 1, from: number, to: number) => pieces.reduce((sum, p) => sum + (p.lit[face] ? Math.max(0, Math.min(p.to, to) - Math.max(p.from, from)) : 0), 0);
  const crossLines = sorted([c0, c1, ...(axis === 0 ? plate.ys : plate.xs).filter((v) => v > c0 && v < c1)]);
  const endWall = [a0 - PROBE_M, a1 + PROBE_M].map((a) => crossLines.slice(1).reduce((sum, to, i) => sum + (outsideAt(plate, pointOf(axis, a, (crossLines[i] + to) / 2)) ? to - crossLines[i] : 0), 0));

  /** A home from front to back, with the floor beside the stair if there is any. */
  const endCosts = new Map<string, number>();
  const endHome = (i: number, j: number, before: boolean, side: 0 | 1, nook: number): number => {
    if (i === j) return nook > EPS ? Infinity : 0;
    const key = `${i}|${j}|${before}|${side}|${nook.toFixed(3)}`;
    const known = endCosts.get(key);
    if (known !== undefined) return known;
    const [from, to] = [at(i), at(j)];
    const [n0, n1] = before ? [to, to + nook] : [from - nook, from];
    const end = Math.max(i === 0 ? endWall[0] : 0, j === n ? endWall[1] : 0);
    const faces = [0, 1].map((f) => litOn(f as 0 | 1, from, to) + (f === side ? litOn(side, n0, n1) : 0));
    const area = (to - from) * depth + nook * STAIR.depthM;
    // Floor too far from any window.
    const near = end > 3 ? Math.min(to - from, LIGHT_M) : 0;
    const [d0, d1] = i === 0 && end > 3 ? [from + near, to] : [from, to - near];
    let dark = nook - litOn(side, n0, n1) > EPS ? (nook - litOn(side, n0, n1)) * STAIR.depthM : 0;
    for (const p of pieces) {
      const m = Math.max(0, Math.min(p.to, d1) - Math.max(p.from, d0));
      const windows = Number(p.lit[0]) + Number(p.lit[1]);
      dark += m * Math.max(0, depth - windows * LIGHT_M);
    }
    const best = dark > MAX_DARK_SHARE * area ? null : kindFor(program, area, end ? [...faces, end] : faces);
    const cost = best ? best.cost + COST.spare * dark : Infinity;
    endCosts.set(key, cost);
    return cost;
  };

  interface Middle { cost: number; core: [number, number]; nooks: [number, number]; split: number[] }
  /** The stair, its landing and the homes across from it. */
  const middles = (i: number, j: number, side: 0 | 1): Middle[] => {
    const [from, to] = [at(i), at(j)];
    const slack = to - from - coreM;
    if (slack < -EPS || slack > MAX_NOOK_M + EPS) return [];
    const far = side === 0 ? 1 : 0;
    const one = (p: number, q: number) => {
      const lit = litOn(far, p, q);
      const dark = (q - p - lit) * across;
      const best = dark > MAX_DARK_SHARE * (q - p) * across ? null : kindFor(program, (q - p) * across, [lit]);
      return best ? best.cost + COST.spare * dark : Infinity;
    };
    let [homes, split] = [one(from, to), [from, to]];
    for (let k = i + 1; k < j; k++) {
      const cost = one(from, at(k)) + one(at(k), to);
      if (cost < homes - EPS) [homes, split] = [cost, [from, at(k), to]];
    }
    if (homes === Infinity) return [];
    const nook = slack < MIN_NOOK_M ? 0 : slack;
    const out = pointOf(axis, 0, side === 0 ? -1 : 1);
    // A stair on the sunny side takes the best windows.
    const sunny = litOn(side, from, to) > EPS ? COST.northCore * (to - from) * Math.max(0, Math.cos((plate.facingDeg(out) * Math.PI) / 180)) : 0;
    // With no room for a way in beside the stair, it goes through a home on the ground floor.
    const wayIn = nook >= LOBBY_M - EPS && litOn(side, from, to) > to - from - EPS ? 0 : WAY_IN_COST;
    const cost = homes + wayIn + COST.stair + COST.core * (to - from - nook) * STAIR.depthM + COST.spare * (to - from) * CORRIDOR_M + sunny;
    return nook
      ? [{ cost, core: [from, to - nook], nooks: [0, nook], split }, { cost, core: [from + nook, to], nooks: [nook, 0], split }]
      : [{ cost, core: [from, to], nooks: [0, 0], split }];
  };

  interface Step { from: number; land: [number, number]; side: 0 | 1; middle: Middle }
  const best: { cost: number; step: Step | null }[] = Array.from({ length: n + 1 }, (_, i) => ({ cost: i ? Infinity : 0, step: null }));
  const widths = [0, ...Array.from({ length: Math.floor(MAX_END_HOME_M / step) }, (_, k) => k + 1).filter((k) => k * step >= MIN_END_HOME_M - EPS)];
  for (let l0 = 0; l0 < n; l0++) {
    for (const side of [0, 1] as const)
      for (let l1 = l0 + Math.ceil((coreM - EPS) / step); l1 <= n && at(l1) - at(l0) <= coreM + MAX_NOOK_M + EPS; l1++)
        for (const middle of middles(l0, l1, side)) {
          let [cost, from] = [Infinity, -1];
          for (const w of widths) {
            const m0 = l0 - w;
            if (m0 < 0 || best[m0].cost === Infinity) continue;
            const c = best[m0].cost + endHome(m0, l0, true, side, middle.nooks[0]);
            if (c < cost - EPS) [cost, from] = [c, m0];
          }
          if (cost === Infinity) continue;
          for (const w of widths) {
            const m1 = l1 + w;
            if (m1 > n) break;
            const c = cost + middle.cost + endHome(l1, m1, false, side, middle.nooks[1]);
            if (c < best[m1].cost - EPS) best[m1] = { cost: c, step: { from, land: [l0, l1], side, middle } };
          }
        }
  }
  if (best[n].cost === Infinity) return null;

  const groups: Omit<Group, 'path' | 'storeys'>[] = [];
  for (let to = n; to > 0; ) {
    const { from, land, side, middle } = best[to].step!;
    const [l0, l1] = [at(land[0]), at(land[1])];
    const [k0, k1] = side === 0 ? [c0 + STAIR.depthM, c0 + STAIR.depthM + CORRIDOR_M] : [c1 - STAIR.depthM - CORRIDOR_M, c1 - STAIR.depthM];
    const beside = (p: number, q: number) => (side === 0 ? rectIn(bar, p, q, c0, k0) : rectIn(bar, p, q, k1, c1));
    const facing = (p: number, q: number) => (side === 0 ? rectIn(bar, p, q, k1, c1) : rectIn(bar, p, q, c0, k0));
    const end = (p: number, q: number, nook: [number, number]) => (q - p > EPS ? [[rectIn(bar, p, q, c0, c1), ...(nook[1] - nook[0] > EPS ? [beside(...nook)] : [])]] : []);
    const way = side === 0 ? -1 : 1;
    const strip = (s: 1 | -1, d: number, face: 0 | 1): Omit<Strip, 'corridor'> => ({
      side: s,
      bays: pieces.filter((p) => p.to > l0 + EPS && p.from < l1 - EPS).map((p) => ({ a0: Math.max(p.from, l0), a1: Math.min(p.to, l1), depth: d, lit: p.lit[face], beyond: false, block: '', storeys: 0, crossed: 0, startWall: 0, endWall: 0 })),
    });
    groups.push({
      landing: { axis, a0: l0, a1: l1, c0: k0, c1: k1, wing: rectIn(bar, at(from), at(to), c0, c1), chosen: false, twin: false, link: true },
      core: { strip: { axis, side: way, line: side === 0 ? k0 : k1 }, a0: middle.core[0], a1: middle.core[1], depth: STAIR.depthM, lifts },
      homes: [
        ...end(at(from), l0, [l0, l0 + middle.nooks[0]]),
        ...middle.split.slice(1).map((q, i) => [facing(middle.split[i], q)]),
        ...end(l1, at(to), [l1 - middle.nooks[1], l1]),
      ],
      strips: [strip(way, STAIR.depthM, side), strip(way === 1 ? -1 : 1, across, side === 0 ? 1 : 0)],
    });
    to = from;
  }
  return { cost: best[n].cost, groups: groups.reverse() };
}

/** What is left of a rectangle with another taken out. */
function without(r: Rect, u: Rect): Rect[] {
  if (overlap(r, u) <= EPS) return [r];
  const [x0, x1, y0, y1] = [Math.max(r.x0, u.x0), Math.min(r.x1, u.x1), Math.max(r.y0, u.y0), Math.min(r.y1, u.y1)];
  return [{ ...r, x1: x0 }, { ...r, x0: x1 }, { x0, x1, y0: r.y0, y1: y0 }, { x0, x1, y0: y1, y1: r.y1 }].filter((p) => p.x1 - p.x0 > EPS && p.y1 - p.y0 > EPS);
}

/** How much wall two shapes share. */
const sharedWall = (p: Rect[], q: Rect[]) => p.reduce((sum, a) => sum + q.reduce((n, b) => {
  const [x, y] = [Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)];
  return n + (x > -EPS && y > -EPS ? Math.max(x, y) : 0);
}, 0), 0);

/** Rectangles that touch, as separate shapes. */
function shapesOf(rects: Rect[]): Rect[][] {
  const shapes: Rect[][] = [];
  for (const r of rects) {
    const near = shapes.filter((s) => sharedWall(s, [r]) > 0.5);
    for (const s of near) shapes.splice(shapes.indexOf(s), 1);
    shapes.push([r, ...near.flat()]);
  }
  return shapes;
}

/** The outline of some rectangles that touch. */
export function outlineOf(rects: Rect[]): Metres[] {
  const [xs, ys] = [sorted(rects.flatMap((r) => [r.x0, r.x1])), sorted(rects.flatMap((r) => [r.y0, r.y1]))];
  const full = (i: number, j: number) => i >= 0 && j >= 0 && i < xs.length - 1 && j < ys.length - 1 && rects.some((r) => r.x0 < (xs[i] + xs[i + 1]) / 2 && r.x1 > (xs[i] + xs[i + 1]) / 2 && r.y0 < (ys[j] + ys[j + 1]) / 2 && r.y1 > (ys[j] + ys[j + 1]) / 2);
  const next = new Map<string, [number, number]>();
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < ys.length - 1; j++) {
    if (!full(i, j)) continue;
    if (!full(i, j - 1)) next.set(`${i},${j}`, [i + 1, j]);
    if (!full(i + 1, j)) next.set(`${i + 1},${j}`, [i + 1, j + 1]);
    if (!full(i, j + 1)) next.set(`${i + 1},${j + 1}`, [i, j + 1]);
    if (!full(i - 1, j)) next.set(`${i},${j + 1}`, [i, j]);
  }
  const start = next.keys().next().value!;
  const loop: [number, number][] = [];
  for (let key = start; next.has(key) && loop.length <= next.size; ) {
    const p = next.get(key)!;
    loop.push(p);
    key = p.join();
    if (key === start) break;
  }
  const turns = loop.filter((p, i) => {
    const [a, b] = [loop[(i + loop.length - 1) % loop.length], loop[(i + 1) % loop.length]];
    return (a[0] === p[0]) !== (p[0] === b[0]);
  });
  return turns.map(([i, j]) => [xs[i], ys[j]]);
}

/** The homes on one floor, each a few rectangles, with ways in cut through. Floor too small to stand alone joins the home next to it. */
function unitsOn(plate: FloorPlate, group: Group, lobbies: Core[], program: Program): { units: { rects: Rect[]; size: UnitSize }[]; left: Rect[] } {
  const cuts = lobbies.map(coreRect);
  const access = [rectOf(group.landing.axis, group.landing.a0, group.landing.a1, group.landing.c0, group.landing.c1)];
  const needsDoor = program.door === 'corridor';
  const fitting = (rects: Rect[]) => (!needsDoor || sharedWall(rects, access) >= 1 ? kindFor(program, rects.reduce((sum, r) => sum + areaOf(r), 0), facesOf(plate, rects).faces) : null);
  const parts = group.homes.flatMap((rects) => shapesOf(cuts.reduce((rest, u) => rest.flatMap((r) => without(r, u)), rects)));
  const units = parts.flatMap((rects) => { const kind = fitting(rects); return kind ? [{ rects, size: kind.size }] : []; });
  const left: Rect[] = [];
  for (const rects of parts.filter((p) => !units.some((u) => u.rects === p))) {
    const beside = units.map((u) => ({ u, shared: sharedWall(u.rects, rects), kind: fitting([...u.rects, ...rects]) })).filter((o) => o.shared >= 1.2 && o.kind).sort((p, q) => q.shared - p.shared)[0];
    if (beside) Object.assign(beside.u, { rects: [...beside.u.rects, ...rects], size: beside.kind!.size });
    else left.push(...rects);
  }
  return { units, left };
}

interface Drawing {
  plate: FloorPlate;
  groups: Group[];
  from: number;
  to: number;
  useOf: (block: string) => FloorUse;
  lobbies: Core[];
  homes: Program;
}

function drawFloor({ plate, groups, from, to, useOf, lobbies, homes: program }: Drawing): FloorPlan {
  const toMap = (ring: Metres[]) => ring.map((p) => plate.toMap(plate.toDrawn(p)));
  const drawnArea = (ring: Metres[]) => Math.abs(signedAreaM(ring.map(plate.toDrawn)));
  const box = (r: Rect) => outlineOf([r]);
  const middle = (r: Rect): Position => plate.toMap([(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2]);
  const homes: Home[] = [];
  const premises: Premises[] = [];
  const spare: FloorPlan['spare'] = [];
  const areaFor = new Map<FloorUse, number>();
  for (const group of groups) {
    const use = useOf(group.path);
    const mine = lobbies.filter((l) => overlap(coreRect(l), group.landing.wing) > EPS);
    const { units, left } = unitsOn(plate, group, mine, use === 'apartments' ? program : PROGRAMS[use]);
    for (const { rects, size } of units) {
      const outline = outlineOf(rects);
      const [ring, areaM2] = [toMap(outline), drawnArea(outline)];
      const { faces, openings, ways } = facesOf(plate, rects);
      const wall = faces.reduce((sum, f) => sum + f, 0);
      const front = frontOf(plate, to, outline, group.landing.axis);
      const label = middle(rects.reduce((a, b) => (areaOf(b) > areaOf(a) ? b : a)));
      areaFor.set(use, (areaFor.get(use) ?? 0) + areaM2);
      const kind: UnitKind = size.kind;
      if (isHome(kind)) homes.push({ number: 0, kind, ring, areaM2, windowWallM: wall, front, label, row: homes.length, a0: 0, a1: 1, crossVentilated: airCrosses(openings), kept: false });
      else premises.push({ number: 0, kind, ring, areaM2, floors: 1, frontageM: wall, front, facingDeg: ways.map((w) => plate.facingDeg(w)), label });
    }
    for (const r of left) spare.push({ ring: toMap(box(r)), areaM2: drawnArea(box(r)), storage: false });
  }
  const { xs, ys } = plate;
  return {
    from,
    to,
    uses: [...areaFor].sort((a, b) => b[1] - a[1]).map(([use]) => use),
    homes,
    // Each home stands alone, so there is no shared row to move walls along.
    rows: homes.map((h): Row => ({ fits: () => false, along: () => 0, at: () => h.label })),
    premises,
    corridors: groups.map(({ landing: k }) => toMap(box(rectOf(k.axis, k.a0, k.a1, k.c0, k.c1)))),
    cores: groups.map(({ core }) => {
      const { axis, side, line } = core.strip;
      const part = (a0: number, a1: number, depth: number) => toMap(box(side > 0 ? rectOf(axis, a0, a1, line, line + depth) : rectOf(axis, a0, a1, line - depth, line)));
      return {
        ring: part(core.a0, core.a1, core.depth),
        stair: part(core.a0, core.a0 + STAIR.widthM, STAIR.depthM),
        lifts: Array.from({ length: core.lifts }, (_, i) => part(core.a0 + STAIR.widthM + i * LIFT.widthM, core.a0 + STAIR.widthM + (i + 1) * LIFT.widthM, LIFT.depthM)),
      };
    }),
    lobbies: lobbies.map((l) => toMap(box(coreRect(l)))),
    stores: [],
    spare,
    wings: groups.map(({ landing: k }) => ({ link: true, twin: false, loading: 'none', depthM: k.axis === 0 ? k.wing.y1 - k.wing.y0 : k.wing.x1 - k.wing.x0, ring: toMap(box(k.wing)) })),
    areaM2: plate.storeys.reduce((sum, column, i) => sum + column.reduce((m2, s, j) => m2 + (s >= to ? drawnArea(box({ x0: xs[i], x1: xs[i + 1], y0: ys[j], y1: ys[j + 1] })) : 0), 0), 0),
    escapes: true,
  };
}

/** Every block laid out with homes round its stairs, or why it can't be. */
export function planStairHomes(plate: FloorPlate, tops: number[], heights: FloorHeights, homes: Program, targets?: Targets): ApartmentPlan {
  const none = (reason: string): ApartmentPlan => ({ kind: 'none', reason });
  const blocks = new Map<string, { storeys: number; cells: Rect[] }>();
  for (const [i, column] of plate.owner.entries())
    for (const [j, own] of column.entries()) {
      if (!own) continue;
      if (plate.storeys[i][j] !== own.storeys) return none(STAIR_STEPPED);
      const block = blocks.get(own.path) ?? { storeys: own.storeys, cells: [] };
      block.cells.push({ x0: plate.xs[i], x1: plate.xs[i + 1], y0: plate.ys[j], y1: plate.ys[j + 1] });
      blocks.set(own.path, block);
    }
  if ([...blocks.values()].some((b) => b.storeys < 2)) return none(STAIR_LOW);
  if (topOf(heights, tops[0] - 1) > EGRESS.twoStairsAboveM) return none(STAIR_TOO_TALL);
  const cuts = [...blocks].map(([path, b]) => ({ path, storeys: b.storeys, ways: cutsOf(b.cells) }));

  const layOut = (program: Program): Group[] | null => {
    const filled = new Map<string, ReturnType<typeof fillBar>>();
    const fill = (rect: Rect, storeys: number) => {
      const lifts = liftsFor(storeys, 0);
      const key = [rect.x0, rect.x1, rect.y0, rect.y1, lifts].map((v) => v.toFixed(2)).join();
      if (!filled.has(key)) filled.set(key, barsFor(rect).map((bar) => fillBar(plate, bar, lifts, program)).reduce((a, b) => ((b?.cost ?? Infinity) < (a?.cost ?? Infinity) ? b : a), null));
      return filled.get(key)!;
    };
    const all: Group[] = [];
    for (const { path, storeys, ways } of cuts) {
      let best: { cost: number; groups: Group[] } | null = null;
      for (const way of ways) {
        const parts = way.map((rect) => fill(rect, storeys));
        const cost = parts.reduce((sum, p) => sum + (p?.cost ?? Infinity), 0);
        if (cost < (best?.cost ?? Infinity) - EPS) best = { cost, groups: parts.flatMap((p) => p!.groups.map((g) => ({ ...g, path, storeys, strips: g.strips.map((s) => ({ ...s, bays: s.bays.map((b) => ({ ...b, block: path, storeys })) })) }))) };
      }
      if (!best) return null;
      all.push(...best.groups);
    }
    return all;
  };

  const plain = layOut(homes);
  if (!plain) return none(blocks.size > 1 ? STAIR_SPLIT : STAIR_WINGS_ONLY);
  const groups = targets ? closestMix(plate, plain, targets, homes, layOut) : plain;

  const corridors = groups.map((g) => g.landing);
  const ranges = [...tops].reverse().map((to, i, up): FloorRange & { groups: Group[] } => {
    const here = groups.filter((g) => g.storeys >= to);
    return { from: (up[i - 1] ?? 0) + 1, to, groups: here, redraw: (from, last, useOf, lobbies) => drawFloor({ plate, groups: here, from, to: last, useOf, lobbies, homes }) };
  });
  const cores = groups.map((g) => g.core);
  return {
    kind: 'ok',
    access: 'stairs',
    floors: ranges.map((r) => r.redraw(r.from, r.to, () => 'apartments', [])),
    ranges: ranges.map(({ from, to, redraw }) => ({ from, to, redraw })),
    stairs: cores.length,
    lifts: cores.reduce((sum, c) => sum + c.lifts, 0),
    ground: { lowestStoreys: Math.min(...tops), plate, corridors, strips: groups.flatMap((g, corridor) => g.strips.map((s) => ({ ...s, corridor }))), cores },
    cores: groups.map(({ core, storeys }) => { const r = coreRect(core); return { at: plate.toMap([(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2]), lift: true, to: storeys }; }),
    corridors: [],
    nextStair: null,
    dropped: 0,
  };
}

/** Lays the building out a few times, leaning towards the kinds that are short, and keeps the closest to the mix asked for. */
function closestMix(plate: FloorPlate, plain: Group[], targets: Targets, homes: Program, layOut: (program: Program) => Group[] | null): Group[] {
  const lean = new Map<string, number>();
  let [best, least] = [plain, Infinity];
  for (let round = 0, now: Group[] | null = plain; now && round <= MIX_ROUNDS; round++) {
    const counts = new Map<string, number>();
    let count = 0;
    for (const g of now) for (const u of unitsOn(plate, g, [], homes).units) { counts.set(u.size.kind, (counts.get(u.size.kind) ?? 0) + g.storeys); count += g.storeys; }
    const off = Object.entries(targets).map(([kind, share]) => [kind, (counts.get(kind) ?? 0) / count - share!] as const);
    const miss = off.reduce((sum, [, d]) => sum + Math.abs(d), 0);
    if (miss < least - EPS) [best, least] = [now, miss];
    if (miss < 0.02 || round === MIX_ROUNDS) break;
    for (const [kind, d] of off) lean.set(kind, (lean.get(kind) ?? 0) + d * 150);
    now = layOut({ ...homes, kindCost: (kind) => plainCost(kind) + (lean.get(kind) ?? 0) });
  }
  return best;
}
