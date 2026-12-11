import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { insideRing } from '../lib/sketch/clip';
import { storeyBlocks, topStoreyTone, validFloorHeight, validStoreys } from '../lib/sketch/mass';
import { MASS_COLOURS, MASS_STYLE } from '../theme';

export const MASS_SOURCE = 'mass';
export const MASS_LAYER = 'mass-extrusion';
export const MASS_PLAN_SOURCE = 'mass-plan';
export const MASS_PLAN_LAYER = 'mass-plan-fill';

interface MassFeature {
  type: 'Feature';
  properties: { base: number; height: number; tone: 0 | 1 };
  geometry: { type: 'Polygon'; coordinates: Position[][] };
}
interface MassCollection {
  type: 'FeatureCollection';
  features: MassFeature[];
}

const closeRing = (ring: Position[]) => [...ring, ring[0]];

export function polygonOf(ring: Position[], holes: Position[][] = []): Position[][] {
  return [closeRing(ring), ...holes.filter((h) => insideRing(h[0], ring)).map(closeRing)];
}

export function massCollection(rings: Position[][] | null, storeys: number, floorHeightM: number, holes: Position[][] = []): MassCollection {
  const blocks = storeyBlocks(storeys, floorHeightM);
  const features = (rings ?? []).flatMap((ring) =>
    blocks.map((block): MassFeature => ({
      type: 'Feature',
      properties: { ...block },
      geometry: { type: 'Polygon', coordinates: polygonOf(ring, holes) },
    })),
  );
  return { type: 'FeatureCollection', features };
}

interface PlanFeature {
  type: 'Feature';
  properties: { tone: 0 | 1 };
  geometry: { type: 'Polygon'; coordinates: Position[][] };
}

export function massPlanCollection(rings: Position[][] | null, storeys: number, floorHeightM: number, holes: Position[][] = []): { type: 'FeatureCollection'; features: PlanFeature[] } {
  const features = !validStoreys(storeys) || !validFloorHeight(floorHeightM)
    ? []
    : (rings ?? []).map((ring): PlanFeature => ({
        type: 'Feature',
        properties: { tone: topStoreyTone(storeys) },
        geometry: { type: 'Polygon', coordinates: polygonOf(ring, holes) },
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
        paint: { 'fill-color': ['case', ['==', ['get', 'tone'], 1], MASS_COLOURS.toneB, MASS_COLOURS.toneA], 'fill-opacity': MASS_STYLE.planFillOpacity, 'fill-antialias': false },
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
      'fill-extrusion-color': ['case', ['==', ['get', 'tone'], 1], MASS_COLOURS.toneB, MASS_COLOURS.toneA],
      'fill-extrusion-height': ['get', 'height'],
      'fill-extrusion-base': ['get', 'base'],
      'fill-extrusion-opacity': MASS_STYLE.opacity,
      'fill-extrusion-vertical-gradient': MASS_STYLE.verticalGradient,
    },
  });
}

export function setMassData(map: MapLibreMap, rings: Position[][] | null, storeys: number, floorHeightM: number, solid = false, holes: Position[][] = []): void {
  if (map.getLayer(MASS_LAYER)) map.setPaintProperty(MASS_LAYER, 'fill-extrusion-opacity', solid ? MASS_STYLE.boxOpacity : MASS_STYLE.opacity);
  (map.getSource(MASS_SOURCE) as GeoJSONSource | undefined)?.setData(massCollection(rings, storeys, floorHeightM, holes));
  (map.getSource(MASS_PLAN_SOURCE) as GeoJSONSource | undefined)?.setData(massPlanCollection(rings, storeys, floorHeightM, holes));
}
