import type { Position } from '../geo';
import { CORE_RISE_M } from './apartmentRules';
import type { FloorPlan } from './apartments';
import { insideRing } from './clip';
import { usualHeight, type FloorHeights } from './floors';
import type { Tier } from './stepBacks';

const spotKey = (ring: Position[]) => ring.map((p) => p.map((n) => n.toFixed(7)).join()).join(' ');
const sameSpot = (a: Position[], b: Position[]) => spotKey(a) === spotKey(b);

/** Just inside each corner, so a core against an outside wall is still read as on its own roof. */
function spotsIn(ring: Position[]): Position[] {
  const mid = [0, 1].map((k) => ring.reduce((sum, p) => sum + p[k], 0) / ring.length) as Position;
  return [mid, ...ring.map((p): Position => [p[0] + (mid[0] - p[0]) * 0.02, p[1] + (mid[1] - p[1]) * 0.02])];
}

/** Whether a stair carries on up from this floor: to the next one, or out through the roof. It stops under floors that leave it out. */
export function climbsFrom(floor: number, ring: Position[], floors: FloorPlan[], tiers: Tier[]): boolean {
  const next = floors.find((f) => f.from <= floor + 1 && f.to >= floor + 1);
  return !!next?.cores.some((c) => sameSpot(c.ring, ring)) || !tiers.some((t) => t.storeys > floor && spotsIn(ring).some((p) => insideRing(p, t.ring)));
}

/**
 * The part of each stair and lift core that stands above the roof. A core that ends under a higher floor has none.
 * Each is a tier whose storeys end part way up a floor, so `topOf` gives its top and it can hide things as any tier does.
 */
export function coreHeads(floors: FloorPlan[], tiers: Tier[], heights: FloorHeights): Tier[] {
  const cores = new Map<string, { ring: Position[]; to: number }>();
  for (const { cores: here, to } of floors)
    for (const { ring } of here) {
      const key = spotKey(ring);
      cores.set(key, { ring, to: Math.max(to, cores.get(key)?.to ?? 0) });
    }
  return [...cores.values()].flatMap(({ ring, to }) => {
    const spots = spotsIn(ring);
    const over = tiers.filter((t) => spots.some((p) => insideRing(p, t.ring)));
    const own = over.find((t) => t.storeys === to);
    if (!own || over.some((t) => t.storeys > to)) return [];
    return [{ path: own.path, ring, from: to + 1, storeys: to + CORE_RISE_M / usualHeight(heights) }];
  });
}
