import { EGRESS, HOMES_PER_CORE, LIFT, MIN_HOME_DEPTH_M, TYPICAL_HOME_M2, liftsFor, type Program } from './apartmentRules';
import { EPS, acrossOf, alongOf, corridorRect, junction, overlap, pointOf, rectOf, type Axis, type Corridor } from './corridors';
import { topOf, type FloorHeights } from './floors';
import { storeysAt, type FloorPlate } from './floorPlate';
import type { CoreTurn } from './layout';
import type { Metres } from './projection';
import { seamCuts } from './unfold';
import { COST, MIN_DOOR_WALL_M, MIN_ROOM_M, SAME_SPOT_M, coreParts, coreRect, coreWidth, fillRow, lineOf, onStrip, rowKey, stairSize, unitArea, ventShort, type Core, type Filled, type Stretch, type Strip } from './rows';

export const CORE_STEP_M = 1.5;
/** Finer steps for a stair the person drags. */
export const PIN_STEP_M = 0.5;
/** How hard to look: starting points laid out in full, how far apart stairs are tried, whether each is then moved about, sets of corridors to compare, more to fall back on, and when to give up adding stairs. */
export const EFFORT = { full: { trials: 24, stepM: CORE_STEP_M, tune: true, finalists: 5, reserves: 15, mostStairs: 7 }, draft: { trials: 10, stepM: 3, tune: false, finalists: 2, reserves: 0, mostStairs: 7 } };
export type Effort = typeof EFFORT.full;
export const SEEDS = 24;
export const TUNING_ROUNDS = 2;
/** Corridor samples, 3 m apart, that may look out of reach of a stair and still turn out fine. */
const NEAR_MISS = 2;

/** Up to n of a list, evenly spaced, so the trials differ. */
export const spread = <T>(list: T[], n: number): T[] => (list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.floor((i * list.length) / n)]));

/** Shortest walks along the corridors. */
export function walker(corridors: Corridor[]) {
  const nodes: { p: number; q: number; at: [number, number] }[] = [];
  corridors.forEach((k, p) =>
    corridors.slice(0, p).forEach((o, q) => {
      const at = junction(k, o);
      if (at) nodes.push({ p, q, at });
    }),
  );
  /** Where a junction sits along one of its corridors. */
  const along = (n: (typeof nodes)[number], k: number) => (n.p === k ? n.at[0] : n.q === k ? n.at[1] : null);
  const between = nodes.map((m) => nodes.map((n) => (m === n ? 0 : Math.min(...[m.p, m.q].map((k) => { const [a, b] = [along(m, k), along(n, k)]; return a === null || b === null ? Infinity : Math.abs(a - b); })))));
  nodes.forEach((_, v) => nodes.forEach((__, i) => nodes.forEach((___, j) => { between[i][j] = Math.min(between[i][j], between[i][v] + between[v][j]); })));
  const on = corridors.map((_, k) => nodes.flatMap((n, i) => { const a = along(n, k); return a === null ? [] : [{ i, a }]; }));
  return {
    joined: (p: number, q: number) => p === q || on[p].some((m) => on[q].some((n) => between[m.i][n.i] < Infinity)),
    distance: (p: Stop, q: Stop) => {
      if (p.corridor === q.corridor) return Math.abs(p.a - q.a);
      let best = Infinity;
      for (const m of on[p.corridor]) for (const n of on[q.corridor]) best = Math.min(best, Math.abs(p.a - m.a) + between[m.i][n.i] + Math.abs(q.a - n.a));
      return best;
    },
  };
}
export interface Stop {
  corridor: number;
  a: number;
}
export type Walk = ReturnType<typeof walker>['distance'];

/** The doors to a stair: one on each corridor it stands against. */
export type Doors = Stop[];
const nearestDoor = (from: Stop, doors: Doors, walk: Walk) => doors.reduce((best, d) => Math.min(best, walk(from, d)), Infinity);
export const apart = (p: Doors, q: Doors, walk: Walk) => p.reduce((best, d) => Math.min(best, nearestDoor(d, q, walk)), Infinity);

/** Every corridor a stair opens onto. */
export function doorsOf(c: Core, corridors: Corridor[]): Doors {
  const { axis } = c.strip;
  // The stair, out to the back of the core.
  const [a0, a1] = alongOf(axis, coreParts(c).stair);
  const r = rectOf(axis, a0, a1, ...acrossOf(axis, coreRect(c)));
  return corridors.flatMap((k, corridor): Stop[] => {
    const [c0, c1] = acrossOf(k.axis, r);
    if (Math.abs(c0 - k.c1) > 0.01 && Math.abs(c1 - k.c0) > 0.01) return [];
    const [a0, a1] = alongOf(k.axis, r);
    const [from, to] = [Math.max(a0, k.a0), Math.min(a1, k.a1)];
    return to - from >= MIN_DOOR_WALL_M - EPS ? [{ corridor, a: (from + to) / 2 }] : [];
  });
}

/** How far to a stair, or to the first spot with a choice of two. */
export function escapeM(from: Stop, stairs: Doors[], walk: Walk): number {
  if (!stairs.length) return Infinity;
  const d = stairs.map((s) => nearestDoor(from, s, walk));
  let best = Math.min(...d);
  if (best <= 0) return 0;
  for (let i = 0; i < stairs.length; i++) for (let j = 0; j < i; j++) best = Math.min(best, (d[i] + d[j] - apart(stairs[i], stairs[j], walk)) / 2);
  return best;
}

/** How many pairs of stairs are too close together, or too far from the rest. */
export function badSpacing<T>(stairs: T[], gap: (a: T, b: T) => number): number {
  let bad = 0;
  for (let i = 0; i < stairs.length; i++) for (let j = 0; j < i; j++) if (gap(stairs[i], stairs[j]) < EGRESS.apartMinM) bad++;
  const reached = new Set(stairs.length ? [0] : []);
  for (let grew = true; grew; ) {
    grew = false;
    stairs.forEach((s, i) => {
      if (!reached.has(i) && [...reached].some((r) => gap(s, stairs[r]) <= EGRESS.apartMaxM)) {
        reached.add(i);
        grew = true;
      }
    });
  }
  return bad + stairs.length - reached.size;
}

export interface Level {
  level: number;
  corridors: Corridor[];
}
export interface Group extends Solved {
  /** Checks the escape paths again for another way of filling the same rows. */
  check: (filled: Filled[]) => number;
}
export interface Solved {
  cores: Core[];
  filled: Filled[];
  failed: number;
}

export interface Pin {
  at: Metres;
  lift: boolean;
  /** The highest floor it reaches. */
  to: number;
  landed: boolean;
  turn?: CoreTurn;
}
/** A core's direction on the map, whichever way the plan runs. */
export const turnOf = (plate: FloorPlate, core: Core): CoreTurn => ({ liftDeg: plate.facingDeg(pointOf(core.strip.axis, core.turn?.flip ? -1 : 1, 0), coreMiddle(core)), ...(core.turn?.along ? { along: true } : {}) });
/** Whether lifts this way from the stair are nearer the start of the corridor than its end, for a core at this point. */
const liftsFirst = (plate: FloorPlate, axis: Axis, liftDeg: number, at: Metres) => Math.cos(((plate.facingDeg(pointOf(axis, 1, 0), at) - liftDeg) * Math.PI) / 180) < -0.01;
/** A core turned along the corridor stands the usual way if that keeps it this much nearer. */
const TURN_SHIFT_M = 3;
export const coreMiddle = (c: Core): Metres => {
  const r = coreRect(c);
  return [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2];
};
export function nearestCorridor(corridors: Corridor[], [x, y]: Metres): Corridor {
  const off = (k: Corridor) => {
    const r = corridorRect(k);
    return Math.hypot(Math.max(r.x0 - x, 0, x - r.x1), Math.max(r.y0 - y, 0, y - r.y1));
  };
  return corridors.reduce((best, k) => (off(k) < off(best) ? k : best));
}

/** Places the stairs and lifts for one joined-up set of corridors, trying positions and keeping the one that wastes least. */
export function solveGroup(plate: FloorPlate, here: Level, below: Level[], strips: Strip[], members: Set<number>, fixed: Core[], heights: FloorHeights, tallest: number, homes: Program, pins: Pin[], lowest: boolean, stretches: Map<Strip, Stretch[]>, effort: Effort, memo: Map<string, Filled>): Group {
  const { corridors, level } = here;
  const { distance } = walker(corridors);
  const mine = strips.filter((s) => members.has(s.corridor));
  const doors = new Map<Core, Doors>();
  const doorsTo = (c: Core): Doors => {
    let d = doors.get(c);
    if (!d) doors.set(c, (d = doorsOf(c, corridors).filter((s) => members.has(s.corridor))));
    return d;
  };
  const gaps = new Map<Core, Map<Core, number>>();
  /** The walk between two stairs. */
  const gapOf = (a: Core, b: Core): number => {
    let mineTo = gaps.get(a);
    if (!mineTo) gaps.set(a, (mineTo = new Map()));
    let gap = mineTo.get(b);
    if (gap === undefined) mineTo.set(b, (gap = apart(doorsTo(a), doorsTo(b), distance)));
    return gap;
  };
  const rowKeys = mine.map((s) => rowKey(s, corridors[s.corridor]));
  const reached = new Map<Core, boolean[]>();
  /** Which rows a stair takes floor from. */
  const reaches = (c: Core) => {
    let hits = reached.get(c);
    if (!hits) {
      const r = coreRect(c);
      const taken = mine.map((s) => {
        const [k, line] = [corridors[s.corridor], lineOf(corridors[s.corridor], s.side)];
        return s.bays.some((b) => overlap(r, rectOf(k.axis, b.a0, b.a1, ...((s.side > 0 ? [line, line + b.depth] : [line - b.depth, line]) as [number, number]))) > EPS);
      });
      reached.set(c, (hits = taken));
    }
    return hits;
  };
  const fill = (cores: Core[]) =>
    mine.map((s, i) => {
      const k = corridors[s.corridor];
      const key = `${rowKeys[i]}|${cores.filter((c) => reaches(c)[i]).map((c) => `${c.strip.side},${c.a0.toFixed(2)},${c.a1.toFixed(2)}${c.turn?.along ? ',along' : ''}`).join('|')}`;
      let f = memo.get(key);
      if (!f) memo.set(key, (f = fillRow(s, k, cores, homes, stretches.get(s))));
      return f;
    });
  const failures = (cores: Core[], filled: Filled[]) => {
    if (level === 1) return 0;
    const reachable = cores.filter((c) => doorsTo(c).length);
    const stairs = reachable.map(doorsTo);
    let failed = badSpacing(reachable, gapOf);
    filled.forEach((f, i) => {
      for (const u of f.units) {
        const open = u.slices.filter((s) => s.door);
        const corridor = mine[i].corridor;
        const spots = open.length ? [open[0].a0 + 0.5, open[open.length - 1].a1 - 0.5] : [];
        if (Math.min(Infinity, ...spots.map((a) => escapeM({ corridor, a }, stairs, distance))) > EGRESS.doorM + EPS) failed++;
      }
    });
    return failed;
  };

  const already = fixed.filter((c) => doorsTo(c).length > 0);
  const done = (solved: Solved): Group => ({ ...solved, check: (filled) => failures([...already.filter((c) => !solved.cores.includes(c)), ...solved.cores], filled) });
  const minStairs = topOf(heights, tallest - 1) > EGRESS.twoStairsAboveM ? 2 : 1;
  if (level === 1) return done({ cores: [], filled: fill(fixed), failed: 0 });

  const floorM2 = [...members].reduce((sum, i) => sum + overlap(corridorRect(corridors[i]), corridors[i].wing), 0) + mine.reduce((sum, s) => sum + s.bays.reduce((n, b) => n + (b.a1 - b.a0) * b.depth, 0), 0);
  const wanted = liftsFor(level, floorM2);
  const candidates = (lifts: number, step = effort.stepM, placed?: Metres, turn?: CoreTurn): Core[] => {
    const width = coreWidth(lifts, turn?.along);
    const { depthM } = stairSize(!!turn?.along);
    const found = mine.flatMap((s) => {
      const k = corridors[s.corridor];
      const bays = s.bays.filter((b) => !b.beyond && b.depth >= MIN_HOME_DEPTH_M - EPS);
      const starts = new Set<number>();
      for (const b of bays) {
        for (const a of [b.a0, b.a1 - width, b.a1, b.a0 - width]) starts.add(a);
        for (let a = b.a0 + step; a < b.a1; a += step) starts.add(a);
      }
      // A turned core has a new width, so the usual steps would nudge it along.
      if (turn && placed) starts.add(placed[k.axis] - width / 2);
      const taken = stretches.get(s) ?? [];
      for (const t of taken) for (const a of [t.a0 - width, t.a1]) starts.add(a);
      return [...starts].flatMap((a0): Core[] => {
        const a1 = a0 + width;
        if (a0 < k.a0 - EPS || a1 > k.a1 + EPS) return [];
        const under = bays.filter((b) => b.a1 > a0 + EPS && b.a0 < a1 - EPS);
        if (under.reduce((sum, b) => sum + Math.min(b.a1, a1) - Math.max(b.a0, a0), 0) < width - EPS) return [];
        const spareDepth = Math.min(...under.map((b) => b.depth)) - depthM;
        const core: Core = { strip: { axis: k.axis, side: s.side, line: lineOf(k, s.side) }, a0, a1, depth: spareDepth < MIN_ROOM_M ? depthM + spareDepth : depthM, lifts, ...(turn ? { turn: { flip: liftsFirst(plate, k.axis, turn.liftDeg, pointOf(k.axis, (a0 + a1) / 2, lineOf(k, s.side))), along: !!turn.along } } : {}) };
        // Between two corridors it can open onto either.
        const across = corridors.find((o) => o.axis === k.axis && under.every((b) => !b.lit && Math.abs(lineOf(k, s.side) + s.side * b.depth - lineOf(o, s.side > 0 ? -1 : 1)) < EPS) && a0 >= o.a0 - EPS && a1 <= o.a1 + EPS);
        const facing: Core[] = across ? [{ ...core, strip: { axis: k.axis, side: s.side > 0 ? -1 : 1, line: lineOf(across, s.side > 0 ? -1 : 1) } }] : [];
        return [core, ...facing].filter((c) => {
        // A home locked with a stair beside it wraps round that stair, so the stair can stay.
        const own = placed && Math.hypot(coreMiddle(c)[0] - placed[0], coreMiddle(c)[1] - placed[1]) < 0.05;
        if (!own && taken.some((t) => t.a0 < a1 - SAME_SPOT_M && t.a1 > a0 + SAME_SPOT_M)) return false;
        const r = coreRect(c);
        if (seamCuts(plate.bends, r)) return false;
        return !(below.some((l) => l.corridors.some((o) => overlap(corridorRect(o), r) > EPS)) || [...fixed, ...already].some((f) => overlap(coreRect(f), r) > EPS));
        });
      });
    });
    // The corridors below should pass the same doors, so nobody arrives at a wall.
    const lands = found.filter((c) => below.every((l) => l.corridors.some((o) => onStrip(c, o, c.strip.side) && c.a0 >= o.a0 - EPS && c.a1 <= o.a1 + EPS)));
    return lands.length ? lands : found;
  };

  // The person's own stairs first. With a lift among them they are the whole answer, and Parti only says if they fall short.
  const share = Math.ceil(wanted / Math.max(1, pins.filter((p) => p.lift && p.to >= level).length));
  for (const pin of pins) {
    if (pin.landed || pin.to < level || (!lowest && storeysAt(plate, pin.at) < level)) continue;
    const off = (c: Core) => Math.hypot(coreMiddle(c)[0] - pin.at[0], coreMiddle(c)[1] - pin.at[1]);
    const nearest = (list: Core[]) => list.reduce((best, c) => Math.min(best, off(c)), Infinity);
    const spotsFor = (lifts: number): Core[] => {
      const spots = candidates(lifts, PIN_STEP_M, pin.at, pin.turn);
      if (!pin.turn?.along || nearest(spots) < 0.05) return spots;
      const usual = candidates(lifts, PIN_STEP_M, pin.at, { ...pin.turn, along: false });
      return nearest(spots) > nearest(usual) + TURN_SHIFT_M ? usual : spots;
    };
    let spots = spotsFor(pin.lift ? share : 0);
    // One Parti made smaller to fit goes back as it was.
    for (let fewer = share - 1; pin.lift && fewer > 0 && !spots.some((c) => off(c) < 0.05); fewer--) {
      const same = spotsFor(fewer).filter((c) => !spots.length || off(c) < 0.05);
      if (same.length) spots = same;
    }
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
    const n = Math.max(1, Math.ceil((k.a1 - k.a0) / 3));
    return Array.from({ length: n + 1 }, (_, i) => ({ corridor, a: k.a0 + ((k.a1 - k.a0) * i) / n }));
  });
  /** A home beside the last stair can reach this far past it and still have its door close by. */
  const reach = EGRESS.doorM + 7;
  /** From each sample to a stair. */
  const walks = new Map<Core, Float64Array>();
  const walksTo = (c: Core) => {
    let w = walks.get(c);
    if (!w) walks.set(c, (w = Float64Array.from(samples, (p) => nearestDoor(p, doorsTo(c), distance))));
    return w;
  };
  /** Samples too far from a stair whatever home is there, and how far the rest are past the limit. */
  const uncovered = (cores: Core[]): { gap: number; over: number } => {
    const to = cores.map(walksTo);
    const gaps: number[] = [];
    for (let i = 0; i < cores.length; i++) for (let j = 0; j < i; j++) gaps.push(gapOf(cores[i], cores[j]));
    let far = 0;
    let over = 0;
    for (let p = 0; p < samples.length; p++) {
      let best = Infinity;
      for (let i = 0, n = 0; i < to.length; i++) {
        const a = to[i][p];
        if (a < best) best = a;
        for (let j = 0; j < i; j++) best = Math.min(best, (a + to[j][p] - gaps[n++]) / 2);
      }
      if (best > reach) far++;
      over += Math.max(0, best - EGRESS.doorM - 1);
    }
    return { gap: far + 5 * badSpacing(cores, gapOf), over };
  };
  /** The row it stands in, whichever corridor of a pair it opens on. */
  const rowOf = (c: Core) => mine.find((m, i) => corridors[m.corridor].axis === c.strip.axis && reaches(c)[i]);
  /** Rough cost of a spot before the homes are laid out: the window wall it uses up. */
  const rough = (c: Core) => {
    const row = rowOf(c);
    return row ? row.bays.reduce((sum, b) => sum + (b.lit ? Math.max(0, Math.min(b.a1, c.a1) - Math.max(b.a0, c.a0)) : 0), 0) : 0;
  };
  const sunny = (c: Core) => COST.northCore * Math.max(0, Math.cos((plate.facingDeg(pointOf(c.strip.axis, 0, c.strip.side), coreMiddle(c)) * Math.PI) / 180));

  /** The end of a wing has windows on two sides, so a stair there wastes a good corner. */
  const corner = (c: Core) => {
    const ends = rowOf(c)?.bays.flatMap((b) => [...(b.startWall > 0 ? [Math.abs(b.a0 - c.a0)] : []), ...(b.endWall > 0 ? [Math.abs(b.a1 - c.a1)] : [])]) ?? [];
    // Just short of the end it also leaves a strip no home can use.
    return ends.some((off) => off < MIN_ROOM_M) ? COST.cornerCore * (ends.some((off) => off > EPS && off < MIN_ROOM_M) ? 2 : 1) : 0;
  };
  const longestWalk = (cores: Core[]) => {
    const lift = cores.filter((c) => c.lifts > 0).map(walksTo);
    return samples.reduce((most, _, p) => Math.max(most, lift.reduce((least, w) => Math.min(least, w[p]), Infinity)), 0);
  };

  const frontDoors = new Map<Filled, { from: Stop; typical: number }[]>();
  const frontDoorsOf = (f: Filled, corridor: number) => {
    let list = frontDoors.get(f);
    if (!list) {
      list = f.units.flatMap((u) => {
        const open = u.slices.filter((s) => s.door);
        return open.length ? [{ from: { corridor, a: (open[0].a0 + open[open.length - 1].a1) / 2 }, typical: unitArea(u) / TYPICAL_HOME_M2 }] : [];
      });
      frontDoors.set(f, list);
    }
    return list;
  };
  /** How many homes use each lift, when each uses its nearest, and roughly how many that would be if all were middling ones. */
  const sharing = (cores: Core[], filled: Filled[]): { homes: number; typical: number }[] => {
    const lifts = cores.filter((c) => c.lifts > 0).map(doorsTo);
    const using = lifts.map(() => ({ homes: 0, typical: 0 }));
    filled.forEach((f, i) => {
      for (const { from, typical } of lifts.length ? frontDoorsOf(f, mine[i].corridor) : []) {
        const walks = lifts.map((d) => nearestDoor(from, d, distance));
        const nearest = using[walks.indexOf(Math.min(...walks))];
        nearest.homes++;
        nearest.typical += typical;
      }
    });
    return using;
  };
  const crowding = (cores: Core[], filled: Filled[]) => sharing(cores, filled).reduce((sum, l) => sum + Math.max(0, Math.max(l.homes, l.typical) - HOMES_PER_CORE), 0);

  const hasLift = already.some((c) => c.lifts > 0);
  let main = hasLift ? [] : candidates(wanted);
  // A small block may only have room for fewer lifts.
  for (let fewer = wanted - 1; !hasLift && !main.length && fewer > 0; fewer--) main = candidates(fewer);
  const extra = candidates(0);
  /** Fewer spots while working out how many stairs it takes. Each is moved to the best of them all afterwards. */
  const sparse = candidates(0, Math.max(3, effort.stepM));
  const starts: Core[][] = hasLift ? [already] : main.map((c) => [...already, c]);
  let best: (Solved & { score: number }) | null = null;
  const tryAll = (options: Core[][]) => {
    let better = false;
    for (const cores of options) {
      const filled = fill([...fixed.filter((f) => !cores.includes(f)), ...cores]);
      const failed = failures(cores, filled);
      const added = cores.filter((c) => !fixed.includes(c));
      const score = failed * COST.failedDoor + filled.reduce((sum, f) => sum + f.cost, 0) + added.reduce((sum, c) => sum + COST.stair + COST.core * (c.a1 - c.a0) * c.depth + sunny(c) + corner(c), COST.liftWalkPerM * longestWalk(cores) + (effort.tune ? COST.crowded * crowding(cores, filled) : 0)) + COST.oneSided * ventShort(filled);
      if (best && score >= best.score - EPS) continue;
      best = { cores: added, filled, failed, score };
      better = true;
    }
    return better;
  };
  const clear = (cores: Core[]) => cores.every((c, i) => cores.every((o, j) => j >= i || overlap(coreRect(o), coreRect(c)) <= EPS));
  const byLifts = new Map([[0, extra], [wanted, main]]);
  const optionsFor = (lifts: number) => {
    let list = byLifts.get(lifts);
    if (!list) byLifts.set(lifts, (list = candidates(lifts)));
    return list;
  };
  /** Moves one stair at a time to wherever the floor works better. */
  const tune = () => {
    for (let round = 0; round < TUNING_ROUNDS; round++) {
      let better = false;
      const own = () => (best as unknown as Solved).cores.filter((c) => !placed.includes(c));
      for (let i = 0; i < own().length; i++) {
        const cores = own();
        const options = optionsFor(cores[i].lifts).map((c) => [...already, ...cores.map((o, j) => (j === i ? c : o))]);
        better = tryAll(options.filter(clear)) || better;
      }
      if (!better) return;
    }
  };
  /** Adds stairs to these starting points until every door is close enough to one. */
  const grow = (sets: Core[][]) => {
    let lastGap = Infinity;
    for (let count = sets[0]?.length ?? 0; sets.length && count <= effort.mostStairs; count++) {
      const ranked = sets.map((cores) => {
        const { gap, over } = uncovered(cores);
        return { cores, gap, rough: over + cores.reduce((sum, c) => sum + (fixed.includes(c) ? 0 : rough(c)), 0) };
      }).sort((a, b) => a.gap - b.gap || a.rough - b.rough);
      // While some door is sure to be out of reach there is no point laying homes out, unless more stairs have stopped helping.
      const helping = ranked[0].gap > 0 && ranked[0].gap < lastGap && count < effort.mostStairs;
      lastGap = ranked[0].gap;
      // The estimate is a little harsh, so a near miss gets a proper look before another stair goes in.
      if (count >= minStairs && (!helping || ranked[0].gap <= NEAR_MISS)) {
        const good = ranked.filter((r) => r.gap === ranked[0].gap);
        // Half the likeliest, half from right across the range.
        const half = effort.trials / 2;
        tryAll([...good.slice(0, half), ...spread(good.slice(half), half)].map((r) => r.cores));
        if (effort.tune) tune();
        if ((best as Solved | null)?.failed === 0) break;
      }
      const seeds = count === 1 ? ranked : [...ranked.slice(0, SEEDS / 3), ...spread(ranked.slice(SEEDS / 3, Math.ceil(ranked.length / 2)), SEEDS - SEEDS / 3)];
      sets = seeds.flatMap(({ cores }) => sparse.flatMap((c) => (cores.some((o) => overlap(coreRect(o), coreRect(c)) > EPS) ? [] : [[...cores, c]])));
    }
  };
  grow(starts);
  // A long floor is better as a few small groups of homes, so more of its stairs get lifts while that pays.
  if (effort.tune) {
    for (let count = already.concat((best as Solved | null)?.cores ?? []).filter((c) => c.lifts > 0).length; best && count > 0; count++) {
      const cores = [...already, ...(best as Solved).cores.filter((c) => !already.includes(c))];
      // One home over is not worth another lift.
      if (sharing(cores, (best as Solved).filled).every((l) => l.homes <= HOMES_PER_CORE + 1)) break;
      const [one, each] = [optionsFor(1), Math.max(1, Math.ceil(wanted / (count + 1)))];
      // The lifts there already are shared out, not doubled up.
      const shared = cores.map((c) => (c.lifts > each && !already.includes(c) ? { ...c, a1: c.a1 - (c.lifts - each) * LIFT.widthM, lifts: each } : c));
      const own = shared.filter((c) => !already.includes(c));
      const swaps = own.flatMap((s) => (s.lifts ? [] : one.map((c) => shared.map((o) => (o === s ? c : o)))));
      let better = tryAll([...swaps, ...one.map((c) => [...shared, c])].filter(clear));
      // Two lift cores placed afresh can need fewer stairs than one that was added to.
      if (count === 1 && !already.length) {
        const first = optionsFor(each);
        const pairs = first.flatMap((p, i) => one.flatMap((q, j) => (each === 1 && j <= i ? [] : [[p, q]]))).filter(clear);
        const before = best as Solved & { score: number };
        best = null;
        grow(pairs);
        const fresh = best as (Solved & { score: number }) | null;
        if (fresh && fresh.score < before.score - EPS) better = true;
        else best = before;
      }
      if (!better) break;
      tune();
      // Together they may do the job of one already there.
      const now = [...already, ...(best as Solved).cores.filter((c) => !already.includes(c))];
      const fewer = now.filter((c) => !already.includes(c)).map((c) => now.filter((o) => o !== c));
      if (now.length > minStairs && tryAll(fewer.filter((rest) => rest.reduce((sum, c) => sum + c.lifts, 0) >= wanted))) tune();
    }
  }
  return done(best ?? { cores: placed, filled: fill([...fixed, ...placed]), failed: 1 });
}
