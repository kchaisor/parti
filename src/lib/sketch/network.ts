import { CORRIDOR_M, DOUBLE_LOADED_M, MAX_HOME_DEPTH_M, MIN_HOME_DEPTH_M, PROGRAMS, SINGLE_LOADED_M } from './apartmentRules';
import { EPS, acrossOf, alongOf, areaOf, corridorRect, junction, lengthOf, overlap, rectOf, snapCorridor, type Axis, type Corridor, type Rect } from './corridors';
import type { FloorPlate } from './floorPlate';
import type { Metres } from './projection';
import { COST, crossedBy, emptyBlocks, fillRow, rowKey, stripsOf, type Strip } from './rows';
import { seamCuts } from './unfold';

/** A straight part of the building, and where its corridors run across it. */
interface Wing {
  rect: Rect;
  axis: Axis;
  /** The near side of each corridor: one, or two with the lifts and stairs between them. */
  at: number[];
  /** The person placed it. */
  chosen?: boolean;
}
/** The corridors of the whole building. Every floor uses the part of them that is inside it, so they stack. */
export interface Network {
  wings: Wing[];
  /** Where a link joins two corridors: 0 at one end of the stretch they share, 1 at the other. */
  linkAt: number;
  /** A corridor that meets a pair carries on to the far one. */
  through: boolean;
  /** Which corridor takes the floor at a corner first. */
  reversed: boolean;
  /** No row of homes runs from one block into the next. Given up only where a block is too shallow to work alone. */
  strict: boolean;
}

/** How far a wing must stick out of the ones already found to get a corridor of its own. */
const MIN_WING_M = MIN_HOME_DEPTH_M;
/** Closer to square than this, either way would do. */
const NEARLY_SQUARE = 2;
const MAX_WINGS = 6;
/** How many ways to divide a building into wings are looked at. */
const MAX_DIVISIONS = 40;
const BRANCHES = 3;
const PASSES = 2;
/** From this depth, a pair of corridors is tried. */
const PAIR_FROM_M = 20;
/** Room between a pair, for stairs and lifts. */
const PAIR_GAPS_M = [MIN_HOME_DEPTH_M, 7, 8.4];
/** Closest a pair can be dragged together. */
const MIN_PAIR_GAP_M = 3;
const LINK_SPOTS = [0.5, 0, 1, 0.25, 0.75];
/** Side by side corridors nearer than this are one line drawn twice. */
const SAME_LINE_M = 0.5;
/** A shorter piece of corridor serves nobody. */
const MIN_PIECE_M = 3;
/** Rough price of a separate set of corridors, which needs its own lift and stairs. */
const APART_M2 = 60;

const cellsOf = ({ xs, ys, storeys }: FloorPlate, level: number): Rect[] => storeys.flatMap((column, i) => column.flatMap((s, j) => (s >= level ? [{ x0: xs[i], x1: xs[i + 1], y0: ys[j], y1: ys[j + 1] }] : [])));
const isSolid = (cells: Rect[], r: Rect) => cells.reduce((sum, c) => sum + overlap(c, r), 0) >= areaOf(r) - 1e-3;
const holds = (big: Rect, small: Rect) => big.x0 <= small.x0 + EPS && big.x1 >= small.x1 - EPS && big.y0 <= small.y0 + EPS && big.y1 >= small.y1 - EPS;

/** Every rectangle of floor that can't be made bigger. */
function largestRects({ xs, ys, storeys }: FloorPlate): Rect[] {
  const out: Rect[] = [];
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < ys.length - 1; j++) {
      let top = ys.length - 1;
      for (let k = i; k < xs.length - 1; k++) {
        let reach = j;
        while (reach < top && storeys[k][reach] >= 1) reach++;
        top = reach;
        if (top === j) break;
        out.push({ x0: xs[i], x1: xs[k + 1], y0: ys[j], y1: ys[top] });
      }
    }
  }
  out.sort((a, b) => areaOf(b) - areaOf(a));
  return out.reduce<Rect[]>((kept, r) => (kept.some((k) => holds(k, r)) ? kept : [...kept, r]), []);
}

/** Whether a bend runs along inside this wing, so that homes would face into it. */
const bentAcross = (plate: FloorPlate, axis: Axis, r: Rect) =>
  plate.bends.some((b) => { const [[c0, c1], [a0, a1]] = [acrossOf(axis, r), alongOf(axis, r)]; return b.axis !== axis && b.at > c0 + EPS && b.at < c1 - EPS && b.lo < a1 - EPS && b.hi > a0 + EPS; });

/** The ways to divide the building into straight wings. An L is two that share the corner. */
function divisions(plate: FloorPlate): Pick<Wing, 'rect' | 'axis'>[][] {
  const rects = largestRects(plate);
  const found = new Map<string, Pick<Wing, 'rect' | 'axis'>[]>();
  const visit = (wings: Pick<Wing, 'rect' | 'axis'>[], free: Rect[]) => {
    if (found.size >= MAX_DIVISIONS) return;
    const next = rects
      .flatMap((rect) => {
        const gain = free.reduce((sum, c) => sum + overlap(c, rect), 0);
        const long: Axis = rect.x1 - rect.x0 >= rect.y1 - rect.y0 ? 0 : 1;
        const ratio = lengthOf(alongOf(long, rect)) / lengthOf(acrossOf(long, rect));
        const axes: Axis[] = ratio < NEARLY_SQUARE || wings.length ? [long, (1 - long) as Axis] : [long];
        return axes.flatMap((axis) => (lengthOf(acrossOf(axis, rect)) >= SINGLE_LOADED_M - EPS && !bentAcross(plate, axis, rect) && gain / lengthOf(acrossOf(axis, rect)) >= MIN_WING_M - EPS ? [{ rect, axis, gain }] : []));
      })
      .sort((a, b) => b.gain - a.gain);
    if (!next.length || wings.length >= MAX_WINGS) {
      const key = wings.map((w) => `${w.axis}:${Object.values(w.rect).map((v) => v.toFixed(2))}`).join('|');
      if (wings.length) found.set(key, wings);
      return;
    }
    // Each wing found makes the next choice matter less.
    for (const { rect, axis } of next.slice(0, wings.length > 1 ? 1 : 2 * BRANCHES)) visit([...wings, { rect, axis }], free.filter((c) => overlap(c, rect) < areaOf(c) - EPS));
  };
  visit([], cellsOf(plate, 1));
  return [...found.values()];
}

/** The places worth trying for a wing's corridors. */
function spotsAcross(plate: FloorPlate, { rect, axis }: Pick<Wing, 'rect' | 'axis'>): number[][] {
  const [lo, hi] = acrossOf(axis, rect);
  const depth = hi - lo;
  const edges = [[lo], [hi - CORRIDOR_M]];
  if (depth < DOUBLE_LOADED_M - EPS) return edges;
  const middle = (lo + hi - CORRIDOR_M) / 2;
  const both = (c: number) => c >= lo + MIN_HOME_DEPTH_M - EPS && c <= hi - CORRIDOR_M - MIN_HOME_DEPTH_M + EPS;
  // Along a line where the building changes, the corridor can stay on the taller side.
  const lines = (axis === 0 ? plate.ys : plate.xs).flatMap((v) => [v, v - CORRIDOR_M]);
  const shares = [0.4, 0.6].map((s) => lo + (depth - CORRIDOR_M) * s);
  const single = [...lines, ...shares, lo + MAX_HOME_DEPTH_M, hi - CORRIDOR_M - MAX_HOME_DEPTH_M].filter(both);
  const pairs = depth < PAIR_FROM_M ? [] : [...PAIR_GAPS_M, depth - 2 * (CORRIDOR_M + MAX_HOME_DEPTH_M)].flatMap((gap) => {
    const row = (depth - 2 * CORRIDOR_M - gap) / 2;
    return gap >= MIN_HOME_DEPTH_M - EPS && row >= MIN_HOME_DEPTH_M ? [[lo + row, hi - row - CORRIDOR_M]] : [];
  });
  return [[middle], ...single.map((c) => [c]), ...(depth <= MAX_HOME_DEPTH_M + 2 * CORRIDOR_M ? edges : []), ...pairs];
}

/** Turns a network into corridors on the ground: stops them where they meet, and joins up any that don't. */
function lay(cells: Rect[], { wings, linkAt, through, reversed }: Network): Corridor[] {
  const all = wings.flatMap((w, wing) => {
    const [a0, a1] = alongOf(w.axis, w.rect);
    return w.at.map((c0) => ({ wing, k: { axis: w.axis, a0, a1, c0, c1: c0 + CORRIDOR_M, wing: w.rect, chosen: !!w.chosen, twin: w.at.length > 1, link: false } as Corridor }));
  });
  const laid = all.flatMap(({ k, wing }): Corridor[] => {
    let { a0, a1 } = k;
    wings.forEach((o, j) => {
      if (o.axis === k.axis || j === wing) return;
      const [from, to] = alongOf(k.axis, o.rect);
      const [near, far] = alongOf(o.axis, o.rect);
      if (k.c0 < near - EPS || k.c1 > far + EPS) return;
      // The earlier one takes the crossing.
      const [first, last] = [Math.min(...o.at), Math.max(...o.at)];
      if (from <= k.a0 + EPS && to > k.a0 + EPS && to < k.a1 - EPS) a0 = Math.max(a0, (through ? first : last) + (wing < j ? 0 : CORRIDOR_M));
      if (to >= k.a1 - EPS && from < k.a1 - EPS && from > k.a0 + EPS) a1 = Math.min(a1, (through ? last : first) + (wing < j ? CORRIDOR_M : 0));
    });
    return a1 - a0 >= MIN_PIECE_M ? [{ ...k, a0, a1 }] : [];
  });
  // Two wings can want the same line. The first keeps it.
  const out = laid.filter((k, i) => !laid.slice(0, i).some((o) => o.axis === k.axis && overlap(corridorRect(o), rectOf(k.axis, k.a0, k.a1, k.c0 - SAME_LINE_M, k.c1 + SAME_LINE_M)) > EPS));
  let apart = Infinity;
  for (;;) {
    const group = groupsOf(out);
    const sets = new Set(group).size;
    // Stop once they are all joined, or a try has not helped.
    if (sets < 2 || sets >= apart) break;
    apart = sets;
    let best: { length: number; add: () => void } | null = null;
    const offer = (length: number, r: Rect, add: () => void) => {
      if ((!best || length < best.length - EPS) && isSolid(cells, r)) best = { length, add };
    };
    out.forEach((p, i) =>
      out.forEach((q, j) => {
        if (group[i] === group[j]) return;
        if (p.axis === q.axis) {
          const [from, to] = [Math.max(p.a0, q.a0), Math.min(p.a1, q.a1)];
          if (q.c0 < p.c1 || to - from < CORRIDOR_M) return;
          const c0 = from + (to - from - CORRIDOR_M) * linkAt;
          const axis = (1 - p.axis) as Axis;
          const r = rectOf(axis, p.c1, q.c0, c0, c0 + CORRIDOR_M);
          offer(q.c0 - p.c1, r, () => out.push({ axis, a0: p.c1, a1: q.c0, c0, c1: c0 + CORRIDOR_M, wing: r, chosen: false, twin: false, link: true }));
        } else if (p.c0 >= q.a0 - EPS && p.c1 <= q.a1 + EPS) {
          if (q.c0 >= p.a1) offer(q.c0 - p.a1, rectOf(p.axis, p.a1, q.c0, p.c0, p.c1), () => (out[i] = { ...p, a1: q.c0 }));
          else if (q.c1 <= p.a0) offer(p.a0 - q.c1, rectOf(p.axis, q.c1, p.a0, p.c0, p.c1), () => (out[i] = { ...p, a0: q.c1 }));
        }
      }),
    );
    if (!best) break;
    (best as { add: () => void }).add();
  }
  const kept = out.filter((k, i) => out.reduce((sum, o, j) => sum + (i === j ? 0 : overlap(corridorRect(o), corridorRect(k))), 0) < 0.9 * areaOf(corridorRect(k)));
  return reversed ? kept.reverse() : kept;
}

/** Corridors that join up share a number. */
export function groupsOf(corridors: Corridor[]): number[] {
  const group = corridors.map((_, i) => i);
  for (let pass = 0; pass < group.length; pass++) corridors.forEach((p, i) => corridors.forEach((q, j) => { if (junction(p, q)) group[i] = group[j] = Math.min(group[i], group[j]); }));
  return group;
}

/** The parts of the corridors that are inside each block, for blocks on different levels. */
function perBlock(plate: FloorPlate, corridors: Corridor[]): Corridor[] {
  const cells = plate.owner.flatMap((column, i) => column.flatMap((o, j) => (o ? [{ path: o.path, rect: { x0: plate.xs[i], x1: plate.xs[i + 1], y0: plate.ys[j], y1: plate.ys[j + 1] } }] : [])));
  return [...new Set(cells.map((c) => c.path))].flatMap((block) => {
    const own = cells.filter((c) => c.path === block).map((c) => c.rect);
    return within(plate, own, corridors).map((k): Corridor => {
      // The wing goes no further than the block does.
      const beside = own.filter((r) => overlap(r, k.wing) > EPS).map((r) => alongOf(k.axis, r));
      const [from, to] = alongOf(k.axis, k.wing);
      return { ...k, block, wing: rectOf(k.axis, Math.max(from, Math.min(...beside.map((b) => b[0]))), Math.min(to, Math.max(...beside.map((b) => b[1]))), ...acrossOf(k.axis, k.wing)) };
    });
  });
}

/** The parts of the corridors that are inside one floor. */
function within(plate: FloorPlate, cells: Rect[], corridors: Corridor[]): Corridor[] {
  return corridors.flatMap((k): Corridor[] => {
    if (isSolid(cells, corridorRect(k))) return [k];
    if (k.link) return [];
    const lines = (k.axis === 0 ? plate.xs : plate.ys).filter((v) => v > k.a0 + EPS && v < k.a1 - EPS);
    const stops = [k.a0, ...lines, k.a1];
    const [from, to] = alongOf(k.axis, k.wing);
    const [c0, c1] = acrossOf(k.axis, k.wing);
    const pieces: [number, number][] = [];
    for (let i = 0; i < stops.length - 1; i++) {
      if (!isSolid(cells, rectOf(k.axis, stops[i], stops[i + 1], k.c0, k.c1))) continue;
      const last = pieces[pieces.length - 1];
      if (last && last[1] >= stops[i] - EPS) last[1] = stops[i + 1];
      else pieces.push([stops[i], stops[i + 1]]);
    }
    return pieces.filter(([a0, a1]) => a1 - a0 >= MIN_PIECE_M).map(([a0, a1]) => ({ ...k, a0, a1, wing: rectOf(k.axis, a0 <= k.a0 + EPS ? from : a0, a1 >= k.a1 - EPS ? to : a1, c0, c1) }));
  });
}

/** The corridors of every level, tallest first. A piece that no home could open onto is left out. */
export function corridorsOn(plate: FloorPlate, tops: number[], net: Network): Corridor[][] {
  const all = lay(cellsOf(plate, 1), net);
  const ground = plate.apart ? perBlock(plate, all) : all;
  return tops.map((level) => {
    const here = within(plate, cellsOf(plate, level), ground);
    const group = groupsOf(here);
    const { strips } = stripsOf(plate, level, here, net.strict);
    const useful = new Set(strips.filter((s) => fillRow(s, here[s.corridor], [], PROGRAMS.apartments).units.length).map((s) => group[s.corridor]));
    return here.filter((_, i) => useful.has(group[i]));
  });
}

/** The networks that waste least floor before any stairs go in, best first. */
export function likelyNetworks(plate: FloorPlate, tops: number[], most: number): Network[] {
  const levels = tops.map((level, i) => ({ level, cells: cellsOf(plate, level), floors: level - (tops[i + 1] ?? 0) }));
  const ground = cellsOf(plate, 1);
  const cut = new Set(plate.owner.flatMap((c) => c.flatMap((o) => o?.path ?? []))).size > 1;
  const rows = new Map<string, { cost: number; homes: boolean }>();
  const seen = new Map<string, { net: Network; cost: number }>();
  const costOf = (net: Network): number => {
    const whole = lay(ground, net);
    const laid = plate.apart ? perBlock(plate, whole) : whole;
    const key = net.strict + laid.map((k) => [k.axis, k.a0, k.a1, k.c0, ...Object.values(k.wing)].map((v) => v.toFixed(2)).join()).join('|');
    const known = seen.get(key);
    if (known) return known.cost;
    // A corridor can follow a bend, but not run across its seam.
    if (laid.some((k) => seamCuts(plate.bends, corridorRect(k), k.axis))) return Infinity;
    let cost = 0;
    for (const { level, cells, floors } of levels) {
      const here = within(plate, cells, laid);
      const { strips, left } = stripsOf(plate, level, here, net.strict);
      const dead = left.reduce((sum, r) => sum + areaOf(r), 0) + here.reduce((sum, k) => sum + areaOf(corridorRect(k)), 0) + APART_M2 * Math.max(0, new Set(groupsOf(here)).size - 1);
      cost += floors * COST.spare * dead;
      const full: { strip: Strip; homes: boolean }[] = [];
      for (const s of strips) {
        cost += floors * COST.crossed * crossedBy(s);
        const row = rowKey(s, here[s.corridor]);
        let filled = rows.get(row);
        if (filled === undefined) {
          const { cost: lost, units } = fillRow(s, here[s.corridor], [], PROGRAMS.apartments);
          rows.set(row, (filled = { cost: lost, homes: units.length > 0 }));
        }
        cost += floors * filled.cost;
        full.push({ strip: s, homes: filled.homes });
      }
      cost += COST.emptyBlock * emptyBlocks(plate, level, full);
    }
    if (laid.length) seen.set(key, { net, cost });
    return laid.length ? cost : Infinity;
  };
  for (const division of divisions(plate)) {
    const spots = division.map((w) => spotsAcross(plate, w));
    let net: Network = { wings: division.map((w, i) => ({ ...w, at: spots[i][0] })), linkAt: LINK_SPOTS[0], through: false, reversed: false, strict: cut };
    let cost = costOf(net);
    const keep = (next: Network) => {
      const c = costOf(next);
      if (c >= cost - EPS) return false;
      [net, cost] = [next, c];
      return true;
    };
    for (let pass = 0; pass < PASSES; pass++) {
      let better = false;
      division.forEach((_, i) => {
        for (const at of spots[i]) better = keep({ ...net, wings: net.wings.map((w, j) => (j === i ? { ...w, at } : w)) }) || better;
      });
      if (division.length > 1) for (const reversed of [true, false]) better = keep({ ...net, reversed }) || better;
      if (division.length > 1 && net.wings.some((w) => w.at.length > 1)) for (const through of [true, false]) better = keep({ ...net, through }) || better;
      if (cut && !plate.apart) for (const strict of [true, false]) better = keep({ ...net, strict }) || better;
      for (const linkAt of LINK_SPOTS) better = keep({ ...net, linkAt }) || better;
      if (!better) break;
    }
  }
  return [...seen.values()].sort((a, b) => a.cost - b.cost).slice(0, most).map((s) => s.net);
}

/** Moves the corridors the person has placed. Each point speaks for the wing it is nearest the middle of. */
export function withPlaced(net: Network, points: Metres[]): Network {
  const wings = net.wings.map((w) => ({ ...w, at: [...w.at] }));
  for (const p of points) {
    let best: Wing | null = null;
    let off = Infinity;
    for (const w of wings) {
      const { rect, axis } = w;
      if (p[0] < rect.x0 - 0.1 || p[0] > rect.x1 + 0.1 || p[1] < rect.y0 - 0.1 || p[1] > rect.y1 + 0.1) continue;
      const [a0, a1] = alongOf(axis, rect);
      const d = Math.abs(p[axis] - (a0 + a1) / 2) / (a1 - a0);
      if (d < off) [best, off] = [w, d];
    }
    if (!best) continue;
    const { axis, rect, at } = best;
    const [lo, hi] = acrossOf(axis, rect);
    const c = p[1 - axis] - CORRIDOR_M / 2;
    if (at.length === 1) at[0] = snapCorridor(lo, hi, c);
    else {
      const [near, far] = at;
      if (Math.abs(c - near) <= Math.abs(c - far)) at[0] = Math.max(lo, Math.min(far - MIN_PAIR_GAP_M - CORRIDOR_M, c));
      else at[1] = Math.min(hi - CORRIDOR_M, Math.max(near + CORRIDOR_M + MIN_PAIR_GAP_M, c));
    }
    best.chosen = true;
  }
  return { ...net, wings };
}
