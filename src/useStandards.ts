import { useMemo } from 'react';
import type { PolygonGeometry } from './lib/geo';
import { findBuildingType } from './lib/sketch/buildingTypes';
import type { Footprint } from './lib/sketch/clip';
import { defaultSuggestions } from './lib/sketch/mass';
import type { Measure } from './lib/sketch/measure';
import { checkStandards, type StandardsResult } from './lib/sketch/standardChecks';
import type { SketchState } from './lib/sketch/state';
import { parcelEdges } from './lib/sketch/streetEdge';

/** Checks the drawn building against the housing standards, live. Uses only what is already loaded. */
export function useStandards(
  state: SketchState,
  measure: Measure | null,
  footprint: Footprint | null,
  zones: string[] | null,
  parcel: PolygonGeometry | null,
  neighbours: PolygonGeometry[],
): StandardsResult | null {
  const edges = useMemo(() => (parcel ? parcelEdges(parcel, neighbours) : []), [parcel, neighbours]);
  return useMemo(() => {
    if (!parcel || !measure || (state.kind !== 'closed' && state.kind !== 'drawing')) return null;
    const type = findBuildingType(state.buildingType);
    if (!type) return null;
    const closed = state.kind === 'closed';
    if (closed && footprint?.kind !== 'ok') return null;
    const { storeys, floorHeightM } = closed ? state.suggestions : defaultSuggestions(type.storeys);
    return checkStandards({
      kind: type.kind,
      zones,
      parcel,
      edges,
      blocks: [{ ring: closed ? state.ring : state.points, storeys, floorHeightM }],
      footprintM2: closed && footprint?.kind === 'ok' ? footprint.areaM2 : null,
      within: measure.within,
    });
  }, [state, measure, footprint, zones, parcel, edges]);
}
