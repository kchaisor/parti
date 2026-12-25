import { useMemo, useState } from 'react';
import { planApartments, type ApartmentPlan } from './lib/sketch/apartments';
import { findBuildingType } from './lib/sketch/buildingTypes';
import type { SketchState } from './lib/sketch/state';
import type { BuiltBlock } from './useSketch';

export const TRIMMED = 'Trim has cut this outline, so Parti can’t lay it out. Pull the walls inside the boundary, or turn Trim to boundary off.';

export interface Apartments {
  plan: ApartmentPlan;
  /** Drawn in the building. */
  shown: boolean;
  setShown: (on: boolean) => void;
  /** Floors shown, counted from the ground. The rest are lifted off. */
  floor: number;
  tallest: number;
  setFloor: (floor: number) => void;
}

/** Breaks an apartment building into homes once it is drawn. Waits while a wall is being pulled. */
export function useApartments(state: SketchState, blocks: BuiltBlock[] | null): Apartments | null {
  const [shown, setShown] = useState(true);
  const [cut, setCut] = useState<number | null>(null);
  const building = state.kind === 'closed' && state.confirmed && !state.pull && findBuildingType(state.buildingType)?.kind === 'apartments' ? state : null;
  const ring = building?.ring;
  const floorHeightM = building?.suggestions.floorHeightM;
  // Picking a block makes new block objects without changing the building.
  const heights = building && blocks ? blocks.map((b) => `${b.path}:${b.storeys}`).join() : null;
  const trimmed = !!blocks?.some((b) => b.footprint.kind !== 'ok' || b.footprint.trimmed);
  const split = building?.split;
  const plan = useMemo((): ApartmentPlan | null => {
    if (!ring || !blocks || floorHeightM === undefined) return null;
    return trimmed ? { kind: 'none', reason: TRIMMED } : planApartments(ring, blocks, floorHeightM);
  }, [ring, split, heights, floorHeightM, trimmed]);
  const tallest = Math.max(1, ...(blocks ?? []).map((b) => b.storeys));
  const floor = Math.min(cut ?? tallest, tallest);
  return useMemo(() => plan && { plan, shown, setShown, floor, tallest, setFloor: (n: number) => setCut(n >= tallest ? null : Math.max(1, n)) }, [plan, shown, floor, tallest]);
}
