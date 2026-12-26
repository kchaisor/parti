import { useMemo } from 'react';
import type { PolygonGeometry } from './lib/geo';
import { planApartments, type FloorPlan } from './lib/sketch/apartments';
import { blocksOf, type Block } from './lib/sketch/blocks';
import { findBuildingType } from './lib/sketch/buildingTypes';
import { footprintOf, type Footprint } from './lib/sketch/clip';
import { openEntrances } from './lib/sketch/entrances';
import { othersOf, siteOf, type Building, type SketchState } from './lib/sketch/state';

/** A block with its footprint on the lot, after any trim. */
export interface BuiltBlock extends Block {
  footprint: Footprint;
}

export function builtBlocks({ ring, split, suggestions }: Pick<Building, 'ring' | 'split' | 'suggestions'>, parcel: PolygonGeometry | null): BuiltBlock[] {
  return blocksOf(ring, split ?? { storeys: suggestions.storeys }).map((b) => ({ ...b, footprint: footprintOf(b.ring, parcel, suggestions.trim) }));
}

/** Another building on the lot, worked out in full. */
export interface OtherOnSite {
  /** Its place among all the buildings, from 0. */
  index: number;
  building: Building;
  blocks: BuiltBlock[];
  footprintM2: number;
  /** Its apartments, or null when it has none. */
  floors: FloorPlan[] | null;
}

function floorsOf(b: Building, blocks: BuiltBlock[], streetDeg: number | null): FloorPlan[] | null {
  if (findBuildingType(b.buildingType)?.kind !== 'apartments' || blocks.some((k) => k.footprint.kind !== 'ok' || k.footprint.trimmed)) return null;
  const plan = planApartments(b.ring, blocks, b.suggestions.floorHeightM);
  return plan.kind === 'ok' ? openEntrances(plan, b.entrances, streetDeg, b.groundUse ?? 'apartments').floors : null;
}

type Worked = Omit<OtherOnSite, 'index'> & { parcel: PolygonGeometry | null; streetDeg: number | null };
/** Buildings never change in place, so each is worked out once and kept while another one is being edited. */
const worked = new WeakMap<Building, Worked>();

function workOut(building: Building, parcel: PolygonGeometry | null, streetDeg: number | null): Worked {
  const kept = worked.get(building);
  if (kept && kept.parcel === parcel && kept.streetDeg === streetDeg) return kept;
  const blocks = builtBlocks(building, parcel);
  const footprint = footprintOf(building.ring, parcel, building.suggestions.trim);
  const made = { building, blocks, footprintM2: footprint.kind === 'ok' ? footprint.areaM2 : 0, floors: floorsOf(building, blocks, streetDeg), parcel, streetDeg };
  worked.set(building, made);
  return made;
}

/** The buildings on the lot other than the one being worked on. */
export function useOthers(state: SketchState, parcel: PolygonGeometry | null, streetDeg: number | null): OtherOnSite[] {
  const others = othersOf(state);
  const slot = state.kind === 'closed' ? (siteOf(state).slot ?? 0) : Infinity;
  const key = siteOf(state).others;
  return useMemo(() => others.map((b, i) => ({ ...workOut(b, parcel, streetDeg), index: i < slot ? i : i + 1 })), [key, slot, parcel, streetDeg]);
}
