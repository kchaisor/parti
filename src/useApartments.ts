import { useMemo, useState } from 'react';
import { planApartments, type ApartmentPlan } from './lib/sketch/apartments';
import { openEntrances, type Entrance } from './lib/sketch/entrances';
import { findBuildingType } from './lib/sketch/buildingTypes';
import type { SketchState } from './lib/sketch/state';
import { heightsOf } from './lib/sketch/floors';
import type { BuiltTier } from './useSketch';

export const TRIMMED = 'Trim has cut this outline, so Parti can’t lay it out. Pull the walls inside the boundary, or turn Trim to boundary off.';

export interface Apartments {
  plan: ApartmentPlan;
  entrances: Entrance[];
  /** The person placed the entrances; otherwise they are Parti's pick. */
  picked: boolean;
  /** Part of the building has no way in. */
  shut: boolean;
  streetDeg: number | null;
  /** Why the townhouses asked for aren't there. */
  useProblem: string | null;
  /** Drawn in the building. */
  shown: boolean;
  setShown: (on: boolean) => void;
  /** Floors shown, counted from the ground. The rest are lifted off. */
  floor: number;
  tallest: number;
  setFloor: (floor: number) => void;
}

/** Breaks an apartment building into homes once it is drawn. Waits while a wall is being pulled. */
export function useApartments(state: SketchState, tiers: BuiltTier[] | null, streetDeg: number | null): Apartments | null {
  const [shown, setShown] = useState(true);
  const [cut, setCut] = useState<number | null>(null);
  const building = state.kind === 'closed' && state.confirmed && !state.pull && findBuildingType(state.buildingType)?.kind === 'apartments' ? state : null;
  const ring = building?.ring;
  const heights = building && heightsOf(building);
  // Picking a block makes new objects without changing the building.
  const floors = building && tiers ? JSON.stringify([heights, tiers.map((t) => [t.path, t.from, t.storeys])]) : null;
  const trimmed = !!tiers?.some((b) => b.footprint.kind !== 'ok' || b.footprint.trimmed);
  const split = building?.split;
  const steps = building?.steps;
  const plan = useMemo((): ApartmentPlan | null => {
    if (!ring || !tiers || heights === null) return null;
    return trimmed ? { kind: 'none', reason: TRIMMED } : planApartments(ring, tiers, heights);
  }, [ring, split, steps, floors, trimmed]);
  const chosen = building?.entrances;
  const uses = building?.uses;
  const opened = useMemo(() => {
    if (plan?.kind !== 'ok') return plan && { plan, entrances: [], shut: false, useProblem: null };
    const { floors, ...rest } = openEntrances(plan, chosen, streetDeg, uses);
    return { plan: { ...plan, floors }, ...rest };
  }, [plan, chosen, streetDeg, uses]);
  const tallest = Math.max(1, ...(tiers ?? []).map((t) => t.storeys));
  const floor = Math.min(cut ?? tallest, tallest);
  return useMemo(() => opened && { ...opened, picked: !!chosen, streetDeg, shown, setShown, floor, tallest, setFloor: (n: number) => setCut(n >= tallest ? null : Math.max(1, n)) }, [opened, chosen, streetDeg, shown, floor, tallest]);
}
