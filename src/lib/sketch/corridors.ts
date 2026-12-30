import { CORRIDOR_M, DOUBLE_LOADED_M, MIN_HOME_DEPTH_M } from './apartmentRules';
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
  /** One of two down the same wing, with the lifts and stairs between them. */
  twin: boolean;
  /** Only joins two others up. */
  link: boolean;
  /** The block it stays inside, where the blocks stand on different levels. */
  block?: string;
}

export const EPS = 1e-6;
export const rectOf = (axis: Axis, a0: number, a1: number, c0: number, c1: number): Rect => (axis === 0 ? { x0: a0, x1: a1, y0: c0, y1: c1 } : { x0: c0, x1: c1, y0: a0, y1: a1 });
export const alongOf = (axis: Axis, r: Rect): [number, number] => (axis === 0 ? [r.x0, r.x1] : [r.y0, r.y1]);
export const acrossOf = (axis: Axis, r: Rect): [number, number] => alongOf((1 - axis) as Axis, r);
export const pointOf = (axis: Axis, a: number, c: number): Metres => (axis === 0 ? [a, c] : [c, a]);
export const overlap = (p: Rect, q: Rect) => Math.max(0, Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0)) * Math.max(0, Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0));
export const corridorRect = (k: Corridor) => rectOf(k.axis, k.a0, k.a1, k.c0, k.c1);
export const areaOf = (r: Rect) => (r.x1 - r.x0) * (r.y1 - r.y0);
export const lengthOf = ([a, b]: [number, number]) => b - a;

/** The nearest line a corridor can take: along either side, or with a full row of homes on both. */
export function snapCorridor(lo: number, hi: number, c: number): number {
  const spots = [lo, hi - CORRIDOR_M];
  if (hi - lo >= DOUBLE_LOADED_M - EPS) spots.push(Math.max(lo + MIN_HOME_DEPTH_M, Math.min(hi - CORRIDOR_M - MIN_HOME_DEPTH_M, c)));
  return spots.reduce((best, s) => (Math.abs(s - c) < Math.abs(best - c) ? s : best));
}

/** Room to walk from one corridor into the next. Two that only touch at a corner don't meet. */
const OPENING_M = 1;
/** Where two corridors meet, as a place along each. */
export function junction(p: Corridor, q: Corridor): [number, number] | null {
  if (p.axis === q.axis || p.block !== q.block) return null;
  const touch = 0.05;
  const alongP = Math.min(p.a1, q.c1) - Math.max(p.a0, q.c0);
  const alongQ = Math.min(q.a1, p.c1) - Math.max(q.a0, p.c0);
  if (Math.min(alongP, alongQ) < -touch || Math.max(alongP, alongQ) < OPENING_M) return null;
  return [(q.c0 + q.c1) / 2, (p.c0 + p.c1) / 2];
}
