import { useEffect, useMemo, type RefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { PolygonGeometry, Position } from './lib/geo';
import type { Ground } from './lib/ground';
import { itemsOf, type SiteData, type Tree } from './lib/site';
import { buriedTrees, countsAsKept, groundFigures, gardenIdeas, type GardenIdea, type GroundFigures, type OpenLot } from './lib/sketch/landscape';
import { easementsOn } from './lib/sketch/siteFacts';
import { insideRing } from './lib/sketch/clip';
import { openGroundM2 } from './lib/sketch/openGround';
import { canopyRule, type CanopyRule } from './lib/sketch/standards';
import type { StandardsResult } from './lib/sketch/standardChecks';
import { buildingsOf, type Building, type SketchState } from './lib/sketch/state';
import { streetFacingDeg, type ParcelEdge } from './lib/sketch/streetEdge';
import { setGrounds } from './map/grounds';
import { builtFootprint } from './useOthers';

/** The ground the buildings cover, and the mapped trees still standing beside them. */
export function openLotOf(buildings: Building[], parcel: PolygonGeometry, trees: Tree[]): OpenLot & { standing: Tree[] } {
  const shapes = buildings.flatMap((b) => {
    const shape = builtFootprint(b, parcel);
    return shape.kind === 'ok' ? [shape] : [];
  });
  const built = shapes.flatMap((s) => s.rings);
  const standing = trees.filter((t) => !built.some((ring) => insideRing(t.at, ring)));
  return { parcel, built, footprintsM2: shapes.map((s) => s.areaM2), standing, existing: standing.filter((t) => countsAsKept(t, { parcel, built })) };
}

export interface GroundsReport {
  figures: GroundFigures | null;
  /** Mapped trees no building stands on. */
  kept: number;
  /** Those too low or too close to a building to count towards the canopy. */
  uncounted: number;
  /** New trees that a building now stands on, by their place in the list. */
  buried: number[];
  /** Null where Parti has no canopy figure for this building. */
  rule: CanopyRule | null;
  /** Mapped trees or easements didn't load, so they can't be worked around. */
  siteMissing: boolean;
  lot: OpenLot & { standing: Tree[] };
  /** Which way the street is, so a small plan can have it at the bottom. */
  streetDeg: number | null;
  /** Changes when anything a suggestion works around does. */
  basis: string;
  suggest: () => GardenIdea[];
}

const NONE: number[] = [];

/** Draws the landscaping, and works out its areas and tree canopy. */
export function useGrounds(
  mapRef: RefObject<MapLibreMap | null>,
  mapReady: boolean,
  state: SketchState,
  parcel: PolygonGeometry | null,
  site: SiteData | null,
  /** Trees Vicmap has on the lot. */
  mapped: Tree[],
  siteShown: boolean,
  edges: ParcelEdge[],
  doors: Position[],
  ground: Ground | null,
  standards: StandardsResult | null,
): GroundsReport | null {
  const grounds = 'grounds' in state ? state.grounds : undefined;
  const picked = state.kind === 'closed' ? state.selectedGround : undefined;
  // Figures wait for a dragged wall or building to be let go.
  const busy = state.kind === 'closed' && (!!state.pull || !!state.drag);
  const lot = useMemo(() => (parcel && state.kind !== 'none' && state.kind !== 'needType' ? openLotOf(buildingsOf(state), parcel, mapped) : null), [state, parcel, mapped]);
  const buried = useMemo(() => (lot && grounds?.trees ? buriedTrees(grounds.trees, lot) : NONE), [lot, grounds]);

  useEffect(() => {
    const map = mapRef.current;
    if (map && mapReady) setGrounds(map, { grounds, picked, parcel, existing: (siteShown && lot?.standing) || [], ground, buried });
  }, [mapRef, mapReady, grounds, picked, parcel, lot, siteShown, ground, buried]);

  const figures = useMemo(() => (lot && grounds && !busy ? groundFigures(lot, grounds) : null), [lot, grounds, busy]);
  const rule = standards?.state === 'checked' && lot ? canopyRule(standards.code, openGroundM2(lot.parcel, [])) : null;
  const siteMissing = !site || site.trees.state === 'failed' || site.easements.state === 'failed';
  const needM2 = rule?.needM2 ?? null;
  const basis = useMemo(() => JSON.stringify([lot?.built, doors, needM2, lot?.existing.length, siteMissing]), [lot, doors, needM2, siteMissing]);
  if (!lot) return null;
  return {
    figures,
    kept: lot.standing.length,
    uncounted: lot.standing.length - lot.existing.length,
    buried,
    rule,
    siteMissing,
    lot,
    streetDeg: streetFacingDeg(edges),
    basis,
    suggest: () => gardenIdeas({ ...lot, edges, doors, easements: site ? easementsOn(lot.parcel, itemsOf(site.easements)) : [], canopyNeedM2: needM2 }),
  };
}
