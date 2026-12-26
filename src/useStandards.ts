import { useMemo } from 'react';
import type { PolygonGeometry } from './lib/geo';
import { findBuildingType } from './lib/sketch/buildingTypes';
import type { Footprint } from './lib/sketch/clip';
import { fitToStandards, type FitPlan } from './lib/sketch/fitStandards';
import { defaultSuggestions } from './lib/sketch/mass';
import { measureSketch, type Measure } from './lib/sketch/measure';
import { checkStandards, type OtherBuilding, type StandardsResult } from './lib/sketch/standardChecks';
import type { SketchState } from './lib/sketch/state';
import { parcelEdges } from './lib/sketch/streetEdge';
import type { BuiltBlock, OtherOnSite } from './useOthers';

export interface StandardsReport {
  result: StandardsResult;
  /** null when there is nothing for Fit to do, or while a wall is being pulled. */
  fit: FitPlan | null;
}

const asOther = (o: OtherOnSite): OtherBuilding => ({ ring: o.building.ring, footprintM2: o.footprintM2 });

/** Checks the drawn building against the housing standards, live. Uses only what is already loaded. */
export function useStandards(
  state: SketchState,
  measure: Measure | null,
  footprint: Footprint | null,
  blocks: BuiltBlock[] | null,
  others: OtherOnSite[],
  zones: string[] | null,
  parcel: PolygonGeometry | null,
  neighbours: PolygonGeometry[],
): StandardsReport | null {
  const edges = useMemo(() => (parcel ? parcelEdges(parcel, neighbours) : []), [parcel, neighbours]);
  const around = useMemo(() => others.map(asOther), [others]);
  const result = useMemo(() => {
    if (!parcel || !measure || (state.kind !== 'closed' && state.kind !== 'drawing')) return null;
    const type = findBuildingType(state.buildingType);
    if (!type) return null;
    const closed = state.kind === 'closed';
    if (closed && footprint?.kind !== 'ok') return null;
    const { storeys, floorHeightM } = closed ? state.suggestions : defaultSuggestions(type.storeys);
    const outline = closed ? state.ring : state.points;
    return checkStandards({
      kind: type.kind,
      zones,
      parcel,
      edges,
      blocks: closed && blocks ? blocks.map((b) => ({ ring: b.ring, storeys: b.storeys, floorHeightM })) : [{ ring: outline, storeys, floorHeightM }],
      outline,
      footprintM2: closed && footprint?.kind === 'ok' ? footprint.areaM2 : null,
      within: measure.within,
      others: around,
    });
  }, [state, measure, footprint, blocks, zones, parcel, edges, around]);

  const building = state.kind === 'closed' && state.confirmed && !state.pull && !state.drag ? state : null;
  const { ring, split, suggestions, buildingType } = building ?? {};
  const fit = useMemo(() => {
    const type = buildingType && findBuildingType(buildingType);
    if (!ring || !suggestions || !type || !parcel) return null;
    const { storeys, floorHeightM, trim } = suggestions;
    return fitToStandards({ ring, storeys, ...(split ? { split } : {}) }, { kind: type.kind, zones, parcel, edges, floorHeightM, trim, others: around });
  }, [ring, split, suggestions, buildingType, zones, parcel, edges, around]);

  return useMemo(() => (result ? { result, fit } : null), [result, fit]);
}

/** Which of the other buildings miss a figure, by their place on the lot, so a problem out of view is not missed. */
export function useMisses(
  others: OtherOnSite[],
  /** The building being worked on, once it is drawn. */
  current: OtherBuilding | null,
  zones: string[] | null,
  parcel: PolygonGeometry | null,
  neighbours: PolygonGeometry[],
): ReadonlySet<number> {
  const edges = useMemo(() => (parcel ? parcelEdges(parcel, neighbours) : []), [parcel, neighbours]);
  return useMemo(() => {
    const missing = others.filter((o) => {
      const kind = findBuildingType(o.building.buildingType)?.kind;
      if (!parcel || !kind) return false;
      const { ring, suggestions } = o.building;
      const result = checkStandards({
        kind,
        zones,
        parcel,
        edges,
        blocks: o.blocks.map((b) => ({ ring: b.ring, storeys: b.storeys, floorHeightM: suggestions.floorHeightM })),
        outline: ring,
        footprintM2: o.footprintM2,
        within: !!measureSketch(ring, true, parcel)?.within,
        others: [...others.filter((p) => p !== o).map(asOther), ...(current ? [current] : [])],
      });
      return result.state !== 'no-zone' && result.checks.some((c) => c.status === 'over');
    });
    return new Set(missing.map((o) => o.index));
  }, [others, current, zones, parcel, edges]);
}
