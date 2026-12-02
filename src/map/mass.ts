import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { MASS_COLOURS } from '../theme';

export const MASS_SOURCE = 'mass';
export const MASS_LAYER = 'mass-extrusion';

interface MassFeature {
  type: 'Feature';
  properties: { height: number };
  geometry: { type: 'Polygon'; coordinates: Position[][] };
}
interface MassCollection {
  type: 'FeatureCollection';
  features: MassFeature[];
}

export function massCollection(rings: Position[][] | null, heightM: number): MassCollection {
  const features = (rings ?? []).map((ring): MassFeature => ({
    type: 'Feature',
    properties: { height: heightM },
    geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] },
  }));
  return { type: 'FeatureCollection', features };
}

export function addMassLayers(map: MapLibreMap): void {
  if (!map.getSource(MASS_SOURCE)) map.addSource(MASS_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  if (map.getLayer(MASS_LAYER)) return;
  map.addLayer({
    id: MASS_LAYER,
    type: 'fill-extrusion',
    source: MASS_SOURCE,
    paint: {
      'fill-extrusion-color': MASS_COLOURS.fill,
      'fill-extrusion-height': ['get', 'height'],
      'fill-extrusion-base': 0,
      'fill-extrusion-opacity': 0.85,
    },
  });
}

export function setMassData(map: MapLibreMap, rings: Position[][] | null, heightM: number): void {
  (map.getSource(MASS_SOURCE) as GeoJSONSource | undefined)?.setData(massCollection(rings, heightM));
}
