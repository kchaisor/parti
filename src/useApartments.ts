import { useMemo, useState } from 'react';
import type { GroundUse } from './lib/sketch/apartmentRules';
import type { Layout } from './lib/sketch/layout';
import { planApartments, type ApartmentPlan } from './lib/sketch/apartments';
import type { Position } from './lib/geo';
import type { FloorPlan, Home } from './lib/sketch/apartments';
import { insideRing } from './lib/sketch/clip';
import { homeAt } from './lib/sketch/places';
import { openEntrances, type Entrance } from './lib/sketch/entrances';
import { findBuildingType } from './lib/sketch/buildingTypes';
import type { SketchState } from './lib/sketch/state';
import type { BuiltBlock } from './useSketch';

export const TRIMMED = 'Trim has cut this outline, so Parti can’t lay it out. Pull the walls inside the boundary, or turn Trim to boundary off.';

export interface Apartments {
  plan: ApartmentPlan;
  entrances: Entrance[];
  /** The person placed the entrances; otherwise they are Parti's pick. */
  picked: boolean;
  /** Part of the building has no way in. */
  shut: boolean;
  streetDeg: number | null;
  /** What was asked for at the bottom of the building. */
  groundUse: GroundUse;
  /** Why it isn't built that way. */
  useProblem: string | null;
  /** Drawn in the building. */
  shown: boolean;
  setShown: (on: boolean) => void;
  /** Floors shown, counted from the ground. The rest are lifted off. */
  floor: number;
  tallest: number;
  setFloor: (floor: number) => void;
  layout: Layout | undefined;
  /** Shows a layout while something is being dragged. null goes back to the real one. */
  preview: (layout: Layout | null) => void;
  /** The apartment picked while arranging. */
  pickedHome: Picked | null;
  pick: (at: Position | null) => void;
}
export interface Picked {
  home: Home;
  /** Its number on the plan. */
  number: number;
  floor: FloorPlan;
}

/** Breaks an apartment building into homes once it is drawn. Waits while a wall is being pulled. */
export function useApartments(state: SketchState, blocks: BuiltBlock[] | null, streetDeg: number | null): Apartments | null {
  const [shown, setShown] = useState(true);
  const [draft, setDraft] = useState<Layout | null>(null);
  const [pickAt, setPickAt] = useState<Position | null>(null);
  const [cut, setCut] = useState<number | null>(null);
  const building = state.kind === 'closed' && state.confirmed && !state.pull && findBuildingType(state.buildingType)?.kind === 'apartments' ? state : null;
  const ring = building?.ring;
  const floorHeightM = building?.suggestions.floorHeightM;
  // Picking a block makes new block objects without changing the building.
  const heights = building && blocks ? blocks.map((b) => `${b.path}:${b.storeys}`).join() : null;
  const trimmed = !!blocks?.some((b) => b.footprint.kind !== 'ok' || b.footprint.trimmed);
  const split = building?.split;
  const layout = (building && draft) ?? building?.layout;
  const plan = useMemo((): ApartmentPlan | null => {
    if (!ring || !blocks || floorHeightM === undefined) return null;
    return trimmed ? { kind: 'none', reason: TRIMMED } : planApartments(ring, blocks, floorHeightM, layout);
  }, [ring, split, heights, floorHeightM, trimmed, layout]);
  const chosen = building?.entrances;
  const groundUse = building?.groundUse ?? 'apartments';
  const opened = useMemo(() => {
    if (plan?.kind !== 'ok') return plan && { plan, entrances: [], shut: false, useProblem: null };
    const { floors, ...rest } = openEntrances(plan, chosen, streetDeg, groundUse);
    return { plan: { ...plan, floors }, ...rest };
  }, [plan, chosen, streetDeg, groundUse]);
  const tallest = Math.max(1, ...(blocks ?? []).map((b) => b.storeys));
  const floor = Math.min(cut ?? tallest, tallest);
  const arranging = !!building?.arranging;
  const pickedHome = useMemo((): Picked | null => {
    if (!pickAt || !arranging || !shown || opened?.plan.kind !== 'ok') return null;
    const storeys = blocks?.find((b) => insideRing(pickAt, b.ring))?.storeys ?? 0;
    const on = opened.plan.floors.find((f) => f.from <= Math.min(storeys, floor) && f.to >= Math.min(storeys, floor));
    const home = on && homeAt(on, pickAt);
    return home ? { home, number: on.homes.indexOf(home) + 1, floor: on } : null;
  }, [pickAt, arranging, shown, opened, blocks, floor]);
  return useMemo(() => opened && { ...opened, picked: !!chosen, streetDeg, groundUse, layout, preview: setDraft, pickedHome, pick: setPickAt, shown, setShown, floor, tallest, setFloor: (n: number) => setCut(n >= tallest ? null : Math.max(1, n)) }, [opened, chosen, streetDeg, groundUse, layout, shown, floor, tallest, pickedHome]);
}
