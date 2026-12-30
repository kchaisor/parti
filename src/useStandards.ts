import { useMemo } from 'react';
import type { PolygonGeometry } from './lib/geo';
import type { Ground } from './lib/ground';
import { dropUnder, type Standing } from './lib/sketch/levels';
import { CORE_RISE_M } from './lib/sketch/apartmentRules';
import { findBuildingType } from './lib/sketch/buildingTypes';
import type { Footprint } from './lib/sketch/clip';
import { fitToStandards, type FitPlan } from './lib/sketch/fitStandards';
import { defaultSuggestions } from './lib/sketch/mass';
import { measureSketch, type Measure } from './lib/sketch/measure';
import { checkStandards, type CheckBlock, type OtherBuilding, type StandardsResult } from './lib/sketch/standardChecks';
import type { Tier } from './lib/sketch/stepBacks';
import type { SketchState } from './lib/sketch/state';
import type { ParcelEdge } from './lib/sketch/streetEdge';
import { heightsOf, topOf, type FloorHeights } from './lib/sketch/floors';
import type { BuiltTier, OtherOnSite } from './useOthers';

export interface StandardsReport {
  result: StandardsResult;
  /** null when there is nothing for Fit to do, or while a wall is being pulled. */
  fit: FitPlan | null;
}

const asOther = (o: OtherOnSite): OtherBuilding => ({ ring: o.building.ring, footprintM2: o.footprintM2 });

/** The top of the highest stair or lift above the roof. */
const coreTop = (heads: Tier[] | undefined, heights: FloorHeights) => (heads?.length ? Math.max(...heads.map((h) => topOf(heights, h.storeys))) : undefined);

const asBlocks = (tiers: BuiltTier[], heights: FloorHeights, building: Standing, ground: Ground | null): CheckBlock[] => tiers.map((t) => ({ dropM: dropUnder(ground)(building, t), ring: t.ring, storeys: t.storeys, from: t.from, heights, riseM: t.roof?.riseM, wallM: t.roof?.wallM }));

/** Checks the drawn building against the housing standards, live. Uses only what is already loaded. */
export function useStandards(
  state: SketchState,
  measure: Measure | null,
  footprint: Footprint | null,
  tiers: BuiltTier[] | null,
  heads: Tier[] | undefined,
  others: OtherOnSite[],
  zones: string[] | null,
  parcel: PolygonGeometry | null,
  edges: ParcelEdge[],
  ground: Ground | null,
): StandardsReport | null {
  const around = useMemo(() => others.map(asOther), [others]);
  const result = useMemo(() => {
    if (!parcel || !measure || (state.kind !== 'closed' && state.kind !== 'drawing')) return null;
    const type = findBuildingType(state.buildingType);
    if (!type) return null;
    const closed = state.kind === 'closed';
    if (closed && footprint?.kind !== 'ok') return null;
    const { storeys, floorHeightM } = defaultSuggestions(type.storeys);
    const outline = closed ? state.ring : state.points;
    return checkStandards({
      kind: type.kind,
      zones,
      parcel,
      edges,
      blocks: closed && tiers ? asBlocks(tiers, heightsOf(state), state, ground) : [{ ring: outline, storeys, heights: floorHeightM }],
      ...(closed ? { coreTopM: coreTop(heads, heightsOf(state)) } : {}),
      outline,
      ...(closed ? { openings: state.openings } : {}),
      footprintM2: closed && footprint?.kind === 'ok' ? footprint.areaM2 : null,
      within: measure.within,
      others: around,
    });
  }, [state, measure, footprint, tiers, heads, zones, parcel, edges, around, ground]);

  const building = state.kind === 'closed' && state.confirmed && !state.pull && !state.drag ? state : null;
  const { ring, split, suggestions, buildingType, uses, steps, roofs, openings, stepped } = building ?? {};
  const coreRiseM = heads?.length ? CORE_RISE_M : undefined;
  const fit = useMemo(() => {
    const type = buildingType && findBuildingType(buildingType);
    if (!ring || !suggestions || !type || !parcel) return null;
    const { storeys, trim } = suggestions;
    return fitToStandards({ ring, storeys, ...(split ? { split } : {}) }, { kind: type.kind, zones, parcel, edges, heights: heightsOf({ suggestions, uses }), steps, roofs, openings, stepped, coreRiseM, trim, others: around, dropUnder: dropUnder(ground) });
  }, [ring, split, suggestions, uses, steps, roofs, openings, stepped, coreRiseM, buildingType, zones, parcel, edges, around, ground]);

  return useMemo(() => (result ? { result, fit } : null), [result, fit]);
}

/** The result for each of the given buildings, by its place on the lot. `current` is one more that stands beside them. */
export function checkEach(buildings: OtherOnSite[], current: OtherBuilding | null, zones: string[] | null, parcel: PolygonGeometry | null, edges: ParcelEdge[], ground: Ground | null): Map<number, StandardsResult> {
  return new Map(
    buildings.flatMap((o): [number, StandardsResult][] => {
      const kind = findBuildingType(o.building.buildingType)?.kind;
      if (!parcel || !kind) return [];
      const { ring } = o.building;
      const result = checkStandards({
        kind,
        zones,
        parcel,
        edges,
        blocks: asBlocks(o.tiers, heightsOf(o.building), o.building, ground),
        coreTopM: coreTop(o.heads, heightsOf(o.building)),
        outline: ring,
        openings: o.building.openings,
        footprintM2: o.footprintM2,
        within: !!measureSketch(ring, true, parcel)?.within,
        others: [...buildings.filter((p) => p !== o).map(asOther), ...(current ? [current] : [])],
      });
      return [[o.index, result]];
    }),
  );
}

/** Which of the other buildings miss a figure, by their place on the lot, so a problem out of view is not missed. */
export function useMisses(
  others: OtherOnSite[],
  /** The building being worked on, once it is drawn. */
  current: OtherBuilding | null,
  zones: string[] | null,
  parcel: PolygonGeometry | null,
  edges: ParcelEdge[],
  ground: Ground | null,
): ReadonlySet<number> {
  return useMemo(() => {
    const checked = checkEach(others, current, zones, parcel, edges, ground);
    return new Set([...checked].filter(([, r]) => r.state !== 'no-zone' && r.checks.some((c) => c.status === 'over')).map(([index]) => index));
  }, [others, current, zones, parcel, edges, ground]);
}
