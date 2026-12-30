import { useMemo, useState } from 'react';
import type { Layout } from './lib/sketch/layout';
import { planApartments, type ApartmentPlan } from './lib/sketch/apartments';
import type { Position } from './lib/geo';
import type { FloorPlan, Home } from './lib/sketch/apartments';
import { insideRing } from './lib/sketch/clip';
import { homeAt, turnedCore } from './lib/sketch/places';
import { openEntrances, type Entrance } from './lib/sketch/entrances';
import { findBuildingType } from './lib/sketch/buildingTypes';
import type { SketchState } from './lib/sketch/state';
import { heightsOf } from './lib/sketch/floors';
import { cutoutsOf } from './lib/sketch/openings';
import { coreHeads } from './lib/sketch/coreHeads';
import type { Tier } from './lib/sketch/stepBacks';
import type { BuiltTier } from './useOthers';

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
  /** The tallest floor shows the top plan with the roof off. Anything higher puts the roof back. */
  setFloor: (floor: number) => void;
  /** The roof is on, so no plan shows from above. */
  roof: boolean;
  /** Being arranged, which keeps the roof off. */
  arranging: boolean;
  /** Stairs and lifts above the roof. */
  heads: Tier[];
  layout: Layout | undefined;
  /** Shows a layout while something is being dragged. null goes back to the real one. */
  preview: (layout: Layout | null) => void;
  /** The layout with a stair or lift core turned to the next way round that fits, or null when none does. */
  turnCore: (index: number) => Pick<Layout, 'cores' | 'corridors' | 'kept'> | null;
  /** The core that was just found to have no room to turn. */
  stuckCore: number | null;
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
export function useApartments(state: SketchState, tiers: BuiltTier[] | null, streetDeg: number | null): Apartments | null {
  const [shown, setShown] = useState(true);
  const [draft, setDraft] = useState<Layout | null>(null);
  const [pickAt, setPickAt] = useState<Position | null>(null);
  /** null: roof on. Infinity: roof off, every floor there. */
  const [cut, setCut] = useState<number | null>(null);
  const building = state.kind === 'closed' && state.confirmed && !state.pull && !state.drag && findBuildingType(state.buildingType)?.kind === 'apartments' ? state : null;
  const ring = building?.ring;
  const heights = building && heightsOf(building);
  // Picking a block makes new objects without changing the building.
  const floors = building && tiers ? JSON.stringify([heights, tiers.map((t) => [t.path, t.from, t.storeys, t.apart])]) : null;
  const trimmed = !!tiers?.some((b) => b.footprint.kind !== 'ok' || b.footprint.trimmed);
  const split = building?.split;
  const steps = building?.steps;
  const openings = building?.openings;
  const layout = (building && draft) ?? building?.layout;
  const planWith = useMemo(() => {
    if (!ring || !tiers || heights === null) return null;
    return (layout: Layout | undefined): ApartmentPlan => (trimmed ? { kind: 'none', reason: TRIMMED } : planApartments(ring, tiers, heights, layout, undefined, cutoutsOf(ring, openings)));
  }, [ring, openings, split, steps, floors, trimmed]);
  const plan = useMemo(() => planWith && planWith(layout), [planWith, layout]);
  const [stuck, setStuck] = useState<{ plan: ApartmentPlan; index: number } | null>(null);
  const stuckCore = stuck && stuck.plan === plan ? stuck.index : null;
  const turnCore = (index: number) => {
    if (!planWith || plan?.kind !== 'ok') return null;
    const places = turnedCore(plan, layout, index, planWith);
    setStuck(places ? null : { plan, index });
    return places;
  };
  const chosen = building?.entrances;
  const uses = building?.uses;
  const opened = useMemo(() => {
    if (plan?.kind !== 'ok') return plan && { plan, entrances: [], shut: false, useProblem: null };
    const { floors, ...rest } = openEntrances(plan, chosen, streetDeg, uses);
    return { plan: { ...plan, floors }, ...rest };
  }, [plan, chosen, streetDeg, uses]);
  const tallest = Math.max(1, ...(tiers ?? []).map((t) => t.storeys));
  const floor = Math.min(cut ?? tallest, tallest);
  const arranging = !!building?.arranging;
  const roof = cut === null && !arranging;
  const heads = useMemo(() => (opened?.plan.kind === 'ok' && tiers && heights !== null ? coreHeads(opened.plan.floors, tiers, heights) : []), [opened, floors]);
  const pickedHome = useMemo((): Picked | null => {
    if (!pickAt || !arranging || !shown || opened?.plan.kind !== 'ok') return null;
    const storeys = Math.max(0, ...(tiers ?? []).filter((t) => insideRing(pickAt, t.ring)).map((t) => t.storeys));
    const on = opened.plan.floors.find((f) => f.from <= Math.min(storeys, floor) && f.to >= Math.min(storeys, floor));
    const home = on && homeAt(on, pickAt);
    return home ? { home, number: home.number, floor: on } : null;
  }, [pickAt, arranging, shown, opened, tiers, floor]);
  return useMemo(() => opened && { ...opened, picked: !!chosen, streetDeg, layout, preview: setDraft, pickedHome, pick: setPickAt, turnCore, stuckCore, shown, setShown, floor, tallest, setFloor: (n: number) => setCut(n > tallest ? null : n === tallest ? Infinity : Math.max(1, n)), roof, arranging, heads }, [opened, planWith, stuckCore, chosen, streetDeg, layout, shown, floor, tallest, pickedHome, roof, arranging, heads]);
}
