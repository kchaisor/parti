import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { NearBuilding } from '../lib/surroundings';
import { SURROUNDINGS_STYLE, THEME_CHANGE_MS } from '../theme';
import { EDGE_HIGHLIGHT_CASING_LAYER } from './pullEdge';

const SOURCE = 'surroundings';
export const SURROUNDINGS_LAYER = 'surroundings-buildings';

/** Drawn after the design, so the design shows through a neighbour standing in front of it. */
export function addSurroundingsLayer(map: MapLibreMap): void {
  if (map.getLayer(SURROUNDINGS_LAYER)) return;
  map.addSource(SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer(
    {
      id: SURROUNDINGS_LAYER,
      type: 'fill-extrusion',
      source: SOURCE,
      paint: {
        'fill-extrusion-color': ['case', ['get', 'known'], SURROUNDINGS_STYLE.colour, SURROUNDINGS_STYLE.unknownColour],
        'fill-extrusion-height': ['get', 'height'],
        'fill-extrusion-base': ['get', 'base'],
        'fill-extrusion-opacity': 0,
        'fill-extrusion-vertical-gradient': true,
      },
    },
    map.getLayer(EDGE_HIGHLIGHT_CASING_LAYER) ? EDGE_HIGHLIGHT_CASING_LAYER : undefined,
  );
}

export function setSurroundings(map: MapLibreMap, buildings: NearBuilding[]): void {
  (map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: buildings } as Parameters<GeoJSONSource['setData']>[0]);
}

/** They come in as the map finishes changing around them, and leave in half the time it takes. */
export function fadeSurroundings(map: MapLibreMap, shown: boolean): void {
  if (!map.getLayer(SURROUNDINGS_LAYER)) return;
  const half = THEME_CHANGE_MS / 2;
  map.setPaintProperty(SURROUNDINGS_LAYER, 'fill-extrusion-opacity-transition', { duration: half, delay: shown ? THEME_CHANGE_MS * 0.8 : 0 });
  map.setPaintProperty(SURROUNDINGS_LAYER, 'fill-extrusion-opacity', shown ? SURROUNDINGS_STYLE.opacity : 0);
}
