import type { ExpressionSpecification, GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { storeyBlocks, topStoreyTone, validFloorHeight, validStoreys } from '../lib/sketch/mass';
import { topOf, usualHeight, type FloorHeights } from '../lib/sketch/floors';
import type { FloorPlan } from '../lib/sketch/apartments';
import { HOME_COLOURS, MASS_COLOURS, MASS_SELECTED_COLOURS, MASS_STYLE, PLAN_COLOURS, PREMISES_COLOURS } from '../theme';

export const MASS_SOURCE = 'mass';
export const MASS_LAYER = 'mass-extrusion';
export const MASS_PLAN_SOURCE = 'mass-plan';
export const MASS_PLAN_LAYER = 'mass-plan-fill';

export const MASS_COLOUR: ExpressionSpecification = [
  'case',
  ['has', 'colour'],
  ['get', 'colour'],
  ['==', ['get', 'selected'], true],
  ['case', ['==', ['get', 'tone'], 1], MASS_SELECTED_COLOURS.toneB, MASS_SELECTED_COLOURS.toneA],
  ['==', ['get', 'tone'], 1],
  MASS_COLOURS.toneB,
  MASS_COLOURS.toneA,
];

interface MassFeature {
  type: 'Feature';
  properties: { base: number; height: number; tone: 0 | 1 };
  geometry: { type: 'Polygon'; coordinates: Position[][] };
}
interface MassCollection {
  type: 'FeatureCollection';
  features: MassFeature[];
}

export function massCollection(rings: Position[][] | null, storeys: number, heights: FloorHeights, from = 1): MassCollection {
  const blocks = storeyBlocks(storeys, heights, undefined, from);
  const features = (rings ?? []).flatMap((ring) =>
    blocks.map((block): MassFeature => ({
      type: 'Feature',
      properties: { ...block },
      geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] },
    })),
  );
  return { type: 'FeatureCollection', features };
}

interface PlanFeature {
  type: 'Feature';
  properties: { tone: 0 | 1 };
  geometry: { type: 'Polygon'; coordinates: Position[][] };
}

export function massPlanCollection(rings: Position[][] | null, storeys: number, heights: FloorHeights): { type: 'FeatureCollection'; features: PlanFeature[] } {
  const features = !validStoreys(storeys) || !validFloorHeight(usualHeight(heights))
    ? []
    : (rings ?? []).map((ring): PlanFeature => ({
        type: 'Feature',
        properties: { tone: topStoreyTone(storeys) },
        geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] },
      }));
  return { type: 'FeatureCollection', features };
}

export const isPlanPitch = (pitchDeg: number) => pitchDeg < MASS_STYLE.planPitchDeg;

interface MassViewMap {
  getPitch(): number;
  getLayer(id: string): unknown;
  setLayoutProperty(id: string, name: string, value: unknown): unknown;
  on(type: 'pitch', fn: () => void): unknown;
  off(type: 'pitch', fn: () => void): unknown;
}

export function syncMassView(map: MassViewMap): void {
  const plan = isPlanPitch(map.getPitch());
  if (map.getLayer(MASS_LAYER)) map.setLayoutProperty(MASS_LAYER, 'visibility', plan ? 'none' : 'visible');
  if (map.getLayer(MASS_PLAN_LAYER)) map.setLayoutProperty(MASS_PLAN_LAYER, 'visibility', plan ? 'visible' : 'none');
}

export function attachMassView(map: MassViewMap): () => void {
  const sync = () => syncMassView(map);
  sync();
  map.on('pitch', sync);
  return () => map.off('pitch', sync);
}

export function addMassLayers(map: MapLibreMap, planBeforeId?: string): void {
  if (!map.getSource(MASS_SOURCE)) map.addSource(MASS_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  if (!map.getSource(MASS_PLAN_SOURCE)) map.addSource(MASS_PLAN_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  if (!map.getLayer(MASS_PLAN_LAYER)) {
    map.addLayer(
      {
        id: MASS_PLAN_LAYER,
        type: 'fill',
        source: MASS_PLAN_SOURCE,
        layout: { visibility: 'none' },
        paint: { 'fill-color': MASS_COLOUR, 'fill-opacity': MASS_STYLE.planFillOpacity, 'fill-antialias': false },
      },
      planBeforeId && map.getLayer(planBeforeId) ? planBeforeId : undefined,
    );
  }
  if (map.getLayer(MASS_LAYER)) return;
  map.addLayer({
    id: MASS_LAYER,
    type: 'fill-extrusion',
    source: MASS_SOURCE,
    paint: {
      'fill-extrusion-color': MASS_COLOUR,
      'fill-extrusion-height': ['get', 'height'],
      'fill-extrusion-base': ['get', 'base'],
      'fill-extrusion-opacity': MASS_STYLE.opacity,
      'fill-extrusion-vertical-gradient': MASS_STYLE.verticalGradient,
    },
  });
}

/** One tier of the building: its footprint pieces and the floors it has. */
export interface MassPart {
  rings: Position[][];
  storeys: number;
  /** The lowest floor drawn. Left out, the ground floor. */
  from?: number;
  selected?: boolean;
}

function joinParts<F extends { properties: object }>(parts: MassPart[], collect: (part: MassPart) => { features: F[] }) {
  const features = parts.flatMap((part) => collect(part).features.map((f) => (part.selected ? { ...f, properties: { ...f.properties, selected: true } } : f)));
  return { type: 'FeatureCollection' as const, features };
}

export const massParts = (parts: MassPart[], heights: FloorHeights) => joinParts(parts, (p) => massCollection(p.rings, p.storeys, heights, p.from));
export const massPlanParts = (parts: MassPart[], heights: FloorHeights) => joinParts(parts, (p) => massPlanCollection(p.rings, p.storeys, heights));

export function setMassData(map: MapLibreMap, parts: MassPart[], heights: FloorHeights): void {
  (map.getSource(MASS_SOURCE) as GeoJSONSource | undefined)?.setData(massParts(parts, heights));
  (map.getSource(MASS_PLAN_SOURCE) as GeoJSONSource | undefined)?.setData(massPlanParts(parts, heights));
}

interface RoomFeature {
  type: 'Feature';
  properties: { colour: string; base: number; height: number };
  geometry: { type: 'Polygon'; coordinates: Position[][] };
}

/** The building made of its apartments, corridors and cores, up to `top` floors. Lower floors come first, so the top one shows in plan. */
export function apartmentCollection(floors: FloorPlan[], heights: FloorHeights, top: number): { type: 'FeatureCollection'; features: RoomFeature[] } {
  const features: RoomFeature[] = [];
  for (const plan of floors) {
    for (let n = plan.from; n <= Math.min(plan.to, top); n++) {
      const add = (ring: Position[], tints: readonly string[], i = 0) =>
        features.push({ type: 'Feature', properties: { colour: tints[(n + i) % 2], base: topOf(heights, n - 1), height: topOf(heights, n) }, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] } });
      plan.spare.forEach((s) => add(s.ring, PLAN_COLOURS.spare));
      plan.corridors.forEach((ring) => add(ring, PLAN_COLOURS.corridor));
      plan.lobbies.forEach((ring) => add(ring, PLAN_COLOURS.corridor));
      plan.homes.forEach((h, i) => add(h.ring, HOME_COLOURS[h.kind], i));
      // One tint up its whole height, so a two-storey home reads as one.
      plan.premises.forEach((p, i) => add(p.ring, PREMISES_COLOURS[p.kind], p.floors > 1 ? i + n : i));
      plan.cores.forEach((c) => add(c.ring, PLAN_COLOURS.core));
    }
  }
  return { type: 'FeatureCollection', features };
}

export function setApartmentData(map: MapLibreMap, floors: FloorPlan[], heights: FloorHeights, top: number): void {
  const data = apartmentCollection(floors, heights, top);
  (map.getSource(MASS_SOURCE) as GeoJSONSource | undefined)?.setData(data);
  (map.getSource(MASS_PLAN_SOURCE) as GeoJSONSource | undefined)?.setData(data);
}
