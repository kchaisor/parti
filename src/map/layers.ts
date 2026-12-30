import type { Map as MapLibreMap } from 'maplibre-gl';
import { PARCEL_COLOURS, PARCEL_LINE_COLOURS, PARCEL_STYLE, type MapTheme } from '../theme';
import { PARCEL_MIN_ZOOM } from '../lib/tiles';
import type { ParcelCollection } from '../lib/geo';
import { DRAPED } from './draped';

export const PARCEL_SOURCE = 'parcels';
export const PARCEL_FILL = 'parcels-fill';
const PARCEL_LINE = 'parcels-line';
const PARCEL_SELECTED_LINE = 'parcels-selected-line';

export function addParcelLayers(map: MapLibreMap): void {
  const empty: ParcelCollection = { type: 'FeatureCollection', features: [] };
  map.addSource(PARCEL_SOURCE, { ...DRAPED, data: empty, promoteId: 'prop_pfi' });
  map.addLayer({
    id: PARCEL_FILL,
    type: 'fill',
    source: PARCEL_SOURCE,
    minzoom: PARCEL_MIN_ZOOM,
    paint: {
      'fill-color': [
        'case',
        ['boolean', ['feature-state', 'selected'], false],
        PARCEL_COLOURS.selectedFill,
        PARCEL_COLOURS.hoverFill,
      ],
      'fill-opacity': [
        'case',
        ['boolean', ['feature-state', 'selected'], false],
        PARCEL_STYLE.selectedOpacity,
        ['boolean', ['feature-state', 'hover'], false],
        PARCEL_STYLE.hoverOpacity,
        PARCEL_STYLE.idleOpacity,
      ],
    },
  });
  map.addLayer({
    id: PARCEL_LINE,
    type: 'line',
    source: PARCEL_SOURCE,
    minzoom: PARCEL_MIN_ZOOM,
    paint: { 'line-color': PARCEL_LINE_COLOURS.dark, 'line-width': PARCEL_STYLE.lineWidth },
  });
  // A layer of its own, because MapLibre can't fade a colour that depends on the lot.
  map.addLayer({
    id: PARCEL_SELECTED_LINE,
    type: 'line',
    source: PARCEL_SOURCE,
    minzoom: PARCEL_MIN_ZOOM,
    paint: {
      'line-color': PARCEL_COLOURS.selectedLine,
      'line-width': PARCEL_STYLE.selectedLineWidth,
      'line-opacity': ['case', ['boolean', ['feature-state', 'selected'], false], 1, 0],
    },
  });
}

export function setParcelTheme(map: MapLibreMap, theme: MapTheme, fadeMs: number): void {
  map.setPaintProperty(PARCEL_LINE, 'line-color-transition', { duration: fadeMs });
  map.setPaintProperty(PARCEL_LINE, 'line-color', PARCEL_LINE_COLOURS[theme]);
}
