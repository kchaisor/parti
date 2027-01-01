import { findBuildingType } from './lib/sketch/buildingTypes';
import type { Footprint } from './lib/sketch/clip';
import type { LotBuilding } from './lib/sketch/parkingSpace';
import type { SketchState } from './lib/sketch/state';
import type { Apartments } from './useApartments';
import type { BuiltTier, OtherOnSite } from './useOthers';

const tallest = (tiers: BuiltTier[]) => Math.max(1, ...tiers.map((t) => t.storeys));
const kindOf = (id: string) => findBuildingType(id)?.kind ?? 'house';

export const asLotBuilding = (o: OtherOnSite): LotBuilding => ({ kind: kindOf(o.building.buildingType), storeys: tallest(o.tiers), footprintM2: o.footprintM2, floors: o.floors });

/** Every building on the lot, or null while one is being drawn, pulled or moved, when its homes aren't worked out. */
export function lotBuildings(state: SketchState, tiers: BuiltTier[] | null, footprint: Footprint | null, apartments: Apartments | null, others: OtherOnSite[]): LotBuilding[] | null {
  if (state.kind !== 'closed' || !state.confirmed || state.pull || state.drag || !tiers || footprint?.kind !== 'ok') return null;
  return [
    ...others.map(asLotBuilding),
    { kind: kindOf(state.buildingType), storeys: tallest(tiers), footprintM2: footprint.areaM2, floors: apartments?.plan.kind === 'ok' ? apartments.plan.floors : null },
  ];
}
