import { useMemo } from 'react';
import type { PolygonGeometry } from './lib/geo';
import { findBuildingType } from './lib/sketch/buildingTypes';
import type { Footprint } from './lib/sketch/clip';
import { fitToStandards, type FitPlan } from './lib/sketch/fitStandards';
import { defaultSuggestions } from './lib/sketch/mass';
import type { Measure } from './lib/sketch/measure';
import { checkStandards, type StandardsResult } from './lib/sketch/standardChecks';
import type { SketchState } from './lib/sketch/state';
import { parcelEdges } from './lib/sketch/streetEdge';
import { heightsOf } from './lib/sketch/floors';
import type { BuiltTier } from './useSketch';

export interface StandardsReport {
  result: StandardsResult;
  /** null when there is nothing for Fit to do, or while a wall is being pulled. */
  fit: FitPlan | null;
}

/** Checks the drawn building against the housing standards, live. Uses only what is already loaded. */
export function useStandards(
  state: SketchState,
  measure: Measure | null,
  footprint: Footprint | null,
  tiers: BuiltTier[] | null,
  zones: string[] | null,
  parcel: PolygonGeometry | null,
  neighbours: PolygonGeometry[],
): StandardsReport | null {
  const edges = useMemo(() => (parcel ? parcelEdges(parcel, neighbours) : []), [parcel, neighbours]);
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
      blocks: closed && tiers ? tiers.map((t) => ({ ring: t.ring, storeys: t.storeys, from: t.from, heights: heightsOf(state) })) : [{ ring: outline, storeys, heights: floorHeightM }],
      outline,
      footprintM2: closed && footprint?.kind === 'ok' ? footprint.areaM2 : null,
      within: measure.within,
    });
  }, [state, measure, footprint, tiers, zones, parcel, edges]);

  const building = state.kind === 'closed' && state.confirmed && !state.pull ? state : null;
  const { ring, split, suggestions, buildingType, uses, steps } = building ?? {};
  const fit = useMemo(() => {
    const type = buildingType && findBuildingType(buildingType);
    if (!ring || !suggestions || !type || !parcel) return null;
    const { storeys, trim } = suggestions;
    return fitToStandards({ ring, storeys, ...(split ? { split } : {}) }, { kind: type.kind, zones, parcel, edges, heights: heightsOf({ suggestions, uses }), steps, trim });
  }, [ring, split, suggestions, uses, steps, buildingType, zones, parcel, edges]);

  return useMemo(() => (result ? { result, fit } : null), [result, fit]);
}
