import type { FloorUse } from './apartmentRules';
import type { Suggestions } from './mass';

/** Floor to floor in metres: one figure for every floor, or a usual one with some floors of their own. Floor 1 is the ground floor. */
export type FloorHeights = number | { usualM: number; own: Readonly<Record<number, number>> };

/** Guess. Shops usually want more height than homes. */
export const SHOP_FLOOR_M = 4;

/** What a floor, or one block of it, is for. */
export interface UseRule {
  floor: number;
  /** Path of a block, and of any it is later split into. Left out, the whole floor. */
  block?: string;
  use: FloorUse;
}

export const usualHeight = (h: FloorHeights) => (typeof h === 'number' ? h : h.usualM);
export const floorHeight = (h: FloorHeights, floor: number) => (typeof h === 'number' ? h : (h.own[floor] ?? h.usualM));

/** Metres from the ground to the top of a floor. 0 is the ground itself. */
export function topOf(h: FloorHeights, floor: number): number {
  if (typeof h === 'number') return floor * h;
  return Object.entries(h.own).reduce((sum, [n, m]) => (Number(n) <= floor ? sum + m - h.usualM : sum), floor * h.usualM);
}

/** Apartments where nobody has said otherwise. The narrowest block that covers this one wins. */
export function useAt(uses: readonly UseRule[] | undefined, floor: number, block = ''): FloorUse {
  let best: UseRule | null = null;
  for (const u of uses ?? []) if (u.floor === floor && block.startsWith(u.block ?? '') && (u.block ?? '').length >= (best?.block ?? '').length) best = u;
  return best?.use ?? 'apartments';
}

/** Sets a floor's use, or one block's, replacing what was said about any part of it. */
export function withUse(uses: readonly UseRule[] | undefined, floor: number, use: FloorUse, block = ''): UseRule[] {
  const rest = (uses ?? []).filter((u) => u.floor !== floor || !(u.block ?? '').startsWith(block));
  if (useAt(rest, floor, block) === use) return rest;
  return [...rest, { floor, use, ...(block ? { block } : {}) }];
}

/** Shops on the ground floor lift it, until the person sets its height. */
export const guessesTallGround = (s: { suggestions: Suggestions; uses?: UseRule[] }) =>
  s.suggestions.ownHeights?.[1] === undefined && s.suggestions.floorHeightM < SHOP_FLOOR_M && !!s.uses?.some((u) => u.floor === 1 && u.use === 'shops');

export function heightsOf(s: { suggestions: Suggestions; uses?: UseRule[] }): FloorHeights {
  const { floorHeightM: usualM, ownHeights } = s.suggestions;
  const own = guessesTallGround(s) ? { ...ownHeights, 1: SHOP_FLOOR_M } : ownHeights;
  return own && Object.keys(own).length ? { usualM, own } : usualM;
}
