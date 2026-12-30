import { useMemo } from 'react';
import type { PolygonGeometry, Position } from './lib/geo';
import { planApartments, type FloorPlan } from './lib/sketch/apartments';
import { blocksOf, type Block } from './lib/sketch/blocks';
import { heightsOf, topOf, type FloorHeights } from './lib/sketch/floors';
import { coreHeads } from './lib/sketch/coreHeads';
import { roofRuleAt, roofShape, roofsOver, type RoofShape } from './lib/sketch/roofs';
import type { Tier } from './lib/sketch/stepBacks';
import { findBuildingType } from './lib/sketch/buildingTypes';
import { footprintOf, joinedFootprint, type Footprint } from './lib/sketch/clip';
import { pierced } from './lib/sketch/openings';
import { openEntrances } from './lib/sketch/entrances';
import { cutoutsIn, othersOf, siteOf, splitOf, tiersIn, type Building, type Form, type SketchState } from './lib/sketch/state';

/** A block with its footprint on the lot, after any trim. */
export interface BuiltBlock extends Block {
  footprint: Footprint;
}

/** The same for one tier of the building: the floors between two step-backs. */
export interface BuiltTier extends Tier {
  footprint: Footprint;
  /** Left out where the roof is flat. A trimmed outline always has a flat one. */
  roof?: RoofShape;
}

/** The ground some outline covers, less any courtyards and notches. */
const groundOf = (ring: Position[], cutouts: Position[][], s: Form, parcel: PolygonGeometry | null) => joinedFootprint(pierced(ring, cutouts).map((r) => footprintOf(r, parcel, s.suggestions.trim)));
export const builtFootprint = (s: Form, parcel: PolygonGeometry | null): Footprint => groundOf(s.ring, cutoutsIn(s), s, parcel);

/** Each block with its whole outline. Its footprint leaves out courtyards and notches. */
export function builtBlocks(s: Form, parcel: PolygonGeometry | null): BuiltBlock[] {
  const cutouts = cutoutsIn(s);
  return blocksOf(s.ring, splitOf(s)).map((b) => ({ ...b, footprint: groundOf(b.ring, cutouts, s, parcel) }));
}
export function builtTiers(s: Form, parcel: PolygonGeometry | null): BuiltTier[] {
  const tiers = tiersIn(s).map((t) => ({ ...t, footprint: footprintOf(t.ring, parcel, s.suggestions.trim) }));
  const roofs = roofsOver(tiers, s.roofs, s.ring);
  return tiers.map((t, i) => (roofs[i] && t.footprint.kind === 'ok' && !t.footprint.trimmed ? { ...t, roof: roofs[i] } : t));
}
/** Folds the faceted roofs up over the stairs and lifts. These are only known once the apartments are laid out under the roof. */
export function hideCores(tiers: BuiltTier[], heads: Tier[], s: Form): BuiltTier[] {
  if (!heads.length) return tiers;
  const heights = heightsOf(s);
  return tiers.map((t) => {
    const rule = roofRuleAt(s.roofs, t.path);
    const cores = heads.filter((h) => h.from === t.storeys + 1).map((h) => ({ ring: h.ring, topM: topOf(heights, h.storeys) - topOf(heights, t.storeys) }));
    return t.roof && rule.form === 'faceted' && cores.length ? { ...t, roof: roofShape(t.ring, rule, s.ring, cores) ?? t.roof } : t;
  });
}
/** How high a building reaches above the ground: its floors, and the roof on them. Stairs and lifts are left out. */
export const reachM = (tiers: BuiltTier[], heights: FloorHeights): number => Math.max(...tiers.map((t) => topOf(heights, t.storeys) + (t.roof?.riseM ?? 0)));

/** Another building on the lot, worked out in full. */
export interface OtherOnSite {
  /** Its place among all the buildings, from 0. */
  index: number;
  building: Building;
  blocks: BuiltBlock[];
  tiers: BuiltTier[];
  footprintM2: number;
  /** Its apartments, or null when it has none. */
  floors: FloorPlan[] | null;
  /** Its stairs and lifts above the roof. */
  heads: Tier[];
}

function homesOf(b: Building, tiers: BuiltTier[], streetDeg: number | null): FloorPlan[] | null {
  if (findBuildingType(b.buildingType)?.kind !== 'apartments' || tiers.some((k) => k.footprint.kind !== 'ok' || k.footprint.trimmed)) return null;
  const plan = planApartments(b.ring, tiers, heightsOf(b), b.layout, undefined, cutoutsIn(b));
  return plan.kind === 'ok' ? openEntrances(plan, b.entrances, streetDeg, b.uses).floors : null;
}

type Worked = Omit<OtherOnSite, 'index'> & { parcel: PolygonGeometry | null; streetDeg: number | null };
/** Buildings never change in place, so each is worked out once and kept while another one is being edited. */
const worked = new WeakMap<Building, Worked>();

function workOut(building: Building, parcel: PolygonGeometry | null, streetDeg: number | null): Worked {
  const kept = worked.get(building);
  if (kept && kept.parcel === parcel && kept.streetDeg === streetDeg) return kept;
  const blocks = builtBlocks(building, parcel);
  const plain = builtTiers(building, parcel);
  const footprint = builtFootprint(building, parcel);
  const floors = homesOf(building, plain, streetDeg);
  const heads = floors ? coreHeads(floors, plain, heightsOf(building)) : [];
  const tiers = hideCores(plain, heads, building);
  const made = { building, blocks, tiers, footprintM2: footprint.kind === 'ok' ? footprint.areaM2 : 0, floors, heads, parcel, streetDeg };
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
