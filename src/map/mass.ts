import type { ExpressionSpecification, GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { storeyBlocks, topStoreyTone, validFloorHeight, validStoreys } from '../lib/sketch/mass';
import { MASS_COLOURS, MASS_SELECTED_COLOURS, MASS_STYLE } from '../theme';

export const MASS_SOURCE = 'mass';
export const MASS_LAYER = 'mass-extrusion';
export const MASS_PLAN_SOURCE = 'mass-plan';
export const MASS_PLAN_LAYER = 'mass-plan-fill';

export const MASS_COLOUR: ExpressionSpecification = [
  'case',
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

export function massCollection(rings: Position[][] | null, storeys: number, floorHeightM: number): MassCollection {
  const blocks = storeyBlocks(storeys, floorHeightM);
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

export function massPlanCollection(rings: Position[][] | null, storeys: number, floorHeightM: number): { type: 'FeatureCollection'; features: PlanFeature[] } {
  const features = !validStoreys(storeys) || !validFloorHeight(floorHeightM)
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

/** One block of the building: its footprint pieces and how many storeys it has. */
export interface MassPart {
  rings: Position[][];
  storeys: number;
  selected?: boolean;
}

function joinParts<F extends { properties: object }>(parts: MassPart[], collect: (part: MassPart) => { features: F[] }) {
  const features = parts.flatMap((part) => collect(part).features.map((f) => (part.selected ? { ...f, properties: { ...f.properties, selected: true } } : f)));
  return { type: 'FeatureCollection' as const, features };
}

export const massParts = (parts: MassPart[], floorHeightM: number) => joinParts(parts, (p) => massCollection(p.rings, p.storeys, floorHeightM));
export const massPlanParts = (parts: MassPart[], floorHeightM: number) => joinParts(parts, (p) => massPlanCollection(p.rings, p.storeys, floorHeightM));

export function setMassData(map: MapLibreMap, parts: MassPart[], floorHeightM: number): void {
  (map.getSource(MASS_SOURCE) as GeoJSONSource | undefined)?.setData(massParts(parts, floorHeightM));
  (map.getSource(MASS_PLAN_SOURCE) as GeoJSONSource | undefined)?.setData(massPlanParts(parts, floorHeightM));
}
