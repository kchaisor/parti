import type { Map as MapLibreMap } from 'maplibre-gl';
import { PARCEL_COLOURS } from '../theme';
import { PARCEL_MIN_ZOOM } from '../lib/tiles';
import type { ParcelCollection } from '../lib/geo';

export const PARCEL_SOURCE = 'parcels';
export const PARCEL_FILL = 'parcels-fill';
const PARCEL_LINE = 'parcels-line';

export function addParcelLayers(map: MapLibreMap): void {
  const empty: ParcelCollection = { type: 'FeatureCollection', features: [] };
  map.addSource(PARCEL_SOURCE, { type: 'geojson', data: empty, promoteId: 'prop_pfi' });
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
        0.45,
        ['boolean', ['feature-state', 'hover'], false],
        0.4,
        0.03,
      ],
    },
  });
  map.addLayer({
    id: PARCEL_LINE,
    type: 'line',
    source: PARCEL_SOURCE,
    minzoom: PARCEL_MIN_ZOOM,
    paint: {
      'line-color': [
        'case',
        ['boolean', ['feature-state', 'selected'], false],
        PARCEL_COLOURS.selectedLine,
        PARCEL_COLOURS.line,
      ],
      'line-width': ['case', ['boolean', ['feature-state', 'selected'], false], 3, 1],
    },
  });
}
