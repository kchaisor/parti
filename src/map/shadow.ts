import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { PolygonGeometry, Position } from '../lib/geo';
import { SHADOW_COLOURS, SHADOW_STYLE } from '../theme';
import { DRAPED } from './draped';
import { FILL_LAYER } from './sketch';

const SHADOW_SOURCE = 'sun-shadow';
const SHADOW_LAYER = 'sun-shadow-fill';
const LOT_SOURCE = 'sun-lot';
const LOT_LAYER = 'sun-lot-line';

/** The shadow lies on the ground, above the lots and below the sketch and the building. */
export function addShadowLayers(map: MapLibreMap): void {
  if (map.getSource(SHADOW_SOURCE)) return;
  const data = { type: 'FeatureCollection' as const, features: [] };
  // Without simplification the pieces keep meeting exactly, so no seams show between them.
  map.addSource(SHADOW_SOURCE, { ...DRAPED, data, tolerance: 0 });
  map.addSource(LOT_SOURCE, { ...DRAPED, data });
  const before = map.getLayer(FILL_LAYER) ? FILL_LAYER : undefined;
  map.addLayer({ id: SHADOW_LAYER, type: 'fill', source: SHADOW_SOURCE, paint: { 'fill-color': SHADOW_COLOURS.shadow, 'fill-opacity': SHADOW_STYLE.opacity, 'fill-antialias': false } }, before);
  map.addLayer({ id: LOT_LAYER, type: 'line', source: LOT_SOURCE, layout: { 'line-join': 'round' }, paint: { 'line-color': SHADOW_COLOURS.lot, 'line-width': SHADOW_STYLE.lotLineWidth } }, before);
}

export function setShadow(map: MapLibreMap, pieces: Position[][], lot: PolygonGeometry | null): void {
  const feature = (geometry: PolygonGeometry) => ({ type: 'Feature' as const, properties: {}, geometry });
  const collection = (features: object[]) => ({ type: 'FeatureCollection', features }) as Parameters<GeoJSONSource['setData']>[0];
  (map.getSource(SHADOW_SOURCE) as GeoJSONSource | undefined)?.setData(collection(pieces.length ? [feature({ type: 'MultiPolygon', coordinates: pieces.map((p) => [[...p, p[0]]]) })] : []));
  (map.getSource(LOT_SOURCE) as GeoJSONSource | undefined)?.setData(collection(lot ? [feature(lot)] : []));
}
