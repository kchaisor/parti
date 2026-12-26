import { CORRIDOR_M, DOUBLE_LOADED_M, MIN_HOME_DEPTH_M, SINGLE_LOADED_M } from './apartmentRules';
import type { FloorPlate } from './floorPlate';
import type { Metres } from './projection';

export interface Rect {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}
/** 0 runs along x, 1 along y. */
export type Axis = 0 | 1;

/** A corridor down one wing. `a` runs along it and `c` across it. */
export interface Corridor {
  axis: Axis;
  a0: number;
  a1: number;
  c0: number;
  c1: number;
  wing: Rect;
  /** The person placed it. */
  chosen: boolean;
}

export const EPS = 1e-6;
export const rectOf = (axis: Axis, a0: number, a1: number, c0: number, c1: number): Rect => (axis === 0 ? { x0: a0, x1: a1, y0: c0, y1: c1 } : { x0: c0, x1: c1, y0: a0, y1: a1 });
export const alongOf = (axis: Axis, r: Rect): [number, number] => (axis === 0 ? [r.x0, r.x1] : [r.y0, r.y1]);
export const acrossOf = (axis: Axis, r: Rect): [number, number] => alongOf((1 - axis) as Axis, r);
export const pointOf = (axis: Axis, a: number, c: number): Metres => (axis === 0 ? [a, c] : [c, a]);
export const overlap = (p: Rect, q: Rect) => Math.max(0, Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0)) * Math.max(0, Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0));
export const corridorRect = (k: Corridor) => rectOf(k.axis, k.a0, k.a1, k.c0, k.c1);
const areaOf = (r: Rect) => (r.x1 - r.x0) * (r.y1 - r.y0);
const lengthOf = ([a, b]: [number, number]) => b - a;

/** How far a wing must stick out of the ones already found to get a corridor of its own. */
const MIN_WING_M = MIN_HOME_DEPTH_M;
/** Closer to square than this, either way would do. */
const NEARLY_SQUARE = 1.3;

function solidRects({ xs, ys, storeys }: FloorPlate, level: number): Rect[] {
  const out: Rect[] = [];
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < ys.length - 1; j++) {
      let top = ys.length - 1;
      for (let k = i; k < xs.length - 1; k++) {
        let reach = j;
        while (reach < top && storeys[k][reach] >= level) reach++;
        top = reach;
        if (top === j) break;
        out.push({ x0: xs[i], x1: xs[k + 1], y0: ys[j], y1: ys[top] });
      }
    }
  }
  return out;
}

interface Wing {
  rect: Rect;
  axis: Axis;
}

/** Splits a floor into straight wings, biggest first: an L is two that share the corner. */
function wingsOf(plate: FloorPlate, level: number, guide: Corridor[]): Wing[] {
  const { xs, ys, storeys } = plate;
  const rects = solidRects(plate, level).sort((a, b) => areaOf(b) - areaOf(a));
  const wings: Wing[] = [];
  const cells: Rect[] = [];
  storeys.forEach((column, i) => column.forEach((s, j) => s >= level && cells.push({ x0: xs[i], x1: xs[i + 1], y0: ys[j], y1: ys[j + 1] })));
  const fits = (r: Rect, axis: Axis) => lengthOf(acrossOf(axis, r)) >= SINGLE_LOADED_M - EPS;
  const free = new Set(cells);
  for (;;) {
    let best: Wing | null = null;
    let most = EPS;
    for (const rect of rects) {
      if (areaOf(rect) <= most) break;
      let gain = 0;
      for (const c of free) gain += overlap(c, rect);
      if (gain <= most) continue;
      const long: Axis = rect.x1 - rect.x0 >= rect.y1 - rect.y0 ? 0 : 1;
      const crossed = wings.find((w) => overlap(w.rect, rect) > 1);
      const like = guide.length ? guide.reduce((a, b) => (overlap(b.wing, rect) > overlap(a.wing, rect) ? b : a)) : null;
      const ratio = lengthOf(alongOf(long, rect)) / lengthOf(acrossOf(long, rect));
      const wanted: Axis = crossed ? ((1 - crossed.axis) as Axis) : like && ratio < NEARLY_SQUARE ? like.axis : long;
      const other = (1 - wanted) as Axis;
      const axis = [wanted, ...(other === long || ratio < NEARLY_SQUARE ? [other] : [])].find((a) => fits(rect, a) && gain / lengthOf(acrossOf(a, rect)) >= MIN_WING_M - EPS);
      if (axis === undefined) continue;
      [best, most] = [{ rect, axis }, gain];
    }
    if (!best) return wings;
    wings.push(best);
    for (const c of free) if (overlap(c, best.rect) > areaOf(c) - EPS) free.delete(c);
  }
}

/** The nearest line a corridor can take: along either side, or with a full row of homes on both. */
export function snapCorridor(lo: number, hi: number, c: number): number {
  const spots = [lo, hi - CORRIDOR_M];
  if (hi - lo >= DOUBLE_LOADED_M - EPS) spots.push(Math.max(lo + MIN_HOME_DEPTH_M, Math.min(hi - CORRIDOR_M - MIN_HOME_DEPTH_M, c)));
  return spots.reduce((best, s) => (Math.abs(s - c) < Math.abs(best - c) ? s : best));
}

/** The wing a point on a corridor speaks for: the one it is nearest the middle of. */
function wingAt(wings: Wing[], p: Metres): number {
  let best = -1;
  let off = Infinity;
  wings.forEach(({ rect, axis }, i) => {
    if (p[0] < rect.x0 - 0.1 || p[0] > rect.x1 + 0.1 || p[1] < rect.y0 - 0.1 || p[1] > rect.y1 + 0.1) return;
    const [a0, a1] = alongOf(axis, rect);
    const d = Math.abs(p[axis] - (a0 + a1) / 2) / (a1 - a0);
    if (d < off) [best, off] = [i, d];
  });
  return best;
}

/** Where the corridor sits across a wing: down the middle, or along one side when only one row of homes fits. */
function placeAcross(plate: FloorPlate, { rect, axis }: Wing, others: Wing[], pinned: Corridor[], wanted: Metres | undefined): [number, number] {
  const [lo, hi] = acrossOf(axis, rect);
  const [from, to] = alongOf(axis, rect);
  const above = pinned.find(
    (k) => k.axis === axis && k.c0 >= lo - EPS && k.c1 <= hi + EPS && Math.min(k.a1, to) - Math.max(k.a0, from) > 1 && Math.max(k.c0 - lo, hi - k.c1) >= MIN_HOME_DEPTH_M - EPS,
  );
  if (above) return [above.c0, above.c1];
  if (wanted) {
    const c0 = snapCorridor(lo, hi, wanted[1 - axis] - CORRIDOR_M / 2);
    return [c0, c0 + CORRIDOR_M];
  }
  if (hi - lo >= DOUBLE_LOADED_M - EPS) return [(lo + hi - CORRIDOR_M) / 2, (lo + hi + CORRIDOR_M) / 2];
  // The corridor takes the side with least to look at: against more building, or else the side away from the sun.
  const { xs, ys, storeys } = plate;
  const side = (s: 1 | -1) => {
    const line = s > 0 ? hi : lo;
    const beside = rectOf(axis, from, to, s > 0 ? line : line - 0.5, s > 0 ? line + 0.5 : line);
    let built = 0;
    storeys.forEach((column, i) => column.forEach((n, j) => n > 0 && (built += overlap(beside, { x0: xs[i], x1: xs[i + 1], y0: ys[j], y1: ys[j + 1] }))));
    const joined = others.some((w) => overlap(w.rect, beside) > EPS) ? 1 : 0;
    const facing = plate.facingDeg(pointOf(axis, 0, s));
    return built / (to - from) + joined + 0.1 * -Math.cos((facing * Math.PI) / 180);
  };
  return side(1) > side(-1) ? [hi - CORRIDOR_M, hi] : [lo, lo + CORRIDOR_M];
}

/**
 * The corridors of one floor. `guide` settles which way a squarish wing runs, and `pinned` holds the corridors of the
 * floors above, which this one lines up with so the stairs and lifts run straight down. `wanted` are points on corridors
 * the person has placed.
 */
export function corridorsOf(plate: FloorPlate, level: number, guide: Corridor[] = [], pinned: Corridor[] = [], wanted: Metres[] = []): Corridor[] {
  const wings = wingsOf(plate, level, guide);
  const spoken = wanted.map((p) => wingAt(wings, p));
  const all = wings.map((w, i): Corridor => {
    const [c0, c1] = placeAcross(plate, w, wings.filter((o) => o !== w), pinned, wanted[spoken.lastIndexOf(i)]);
    const [a0, a1] = alongOf(w.axis, w.rect);
    return { axis: w.axis, a0, a1, c0, c1, wing: w.rect, chosen: spoken.includes(i) };
  });
  // A corridor that ends inside another wing stops where the two meet. The earlier one takes the crossing.
  return all.map((k, i) => {
    let { a0, a1 } = k;
    all.forEach((o, j) => {
      if (o.axis === k.axis) return;
      const [from, to] = alongOf(k.axis, o.wing);
      const [near, far] = alongOf(o.axis, o.wing);
      if (k.c0 < near - EPS || k.c1 > far + EPS) return;
      if (from <= k.a0 + EPS && to > k.a0 + EPS && to < k.a1 - EPS) a0 = Math.max(a0, i < j ? o.c0 : o.c1);
      if (to >= k.a1 - EPS && from < k.a1 - EPS && from > k.a0 + EPS) a1 = Math.min(a1, i < j ? o.c1 : o.c0);
    });
    return { ...k, a0, a1 };
  });
}

/** Where two corridors meet, as a place along each. */
export function junction(p: Corridor, q: Corridor): [number, number] | null {
  if (p.axis === q.axis) return null;
  const touch = 0.05;
  if (q.c1 < p.a0 - touch || q.c0 > p.a1 + touch || p.c1 < q.a0 - touch || p.c0 > q.a1 + touch) return null;
  return [(q.c0 + q.c1) / 2, (p.c0 + p.c1) / 2];
}
