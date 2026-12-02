import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import type { SketchState } from '../lib/sketch/state';
import { SKETCH_COLOURS } from '../theme';

export const SKETCH_SOURCE = 'sketch';
const CLOSE_RADIUS_PX = 12;

type Role = 'fill' | 'line' | 'live' | 'vertex';
interface SketchFeature {
  type: 'Feature';
  properties: { role: Role };
  geometry: { type: 'Polygon'; coordinates: Position[][] } | { type: 'LineString'; coordinates: Position[] } | { type: 'Point'; coordinates: Position };
}
interface SketchCollection {
  type: 'FeatureCollection';
  features: SketchFeature[];
}

export function sketchCollection(state: SketchState, cursor: Position | null): SketchCollection {
  const features: SketchFeature[] = [];
  if (state.kind === 'closed') {
    if (!state.confirmed) features.push({ type: 'Feature', properties: { role: 'fill' }, geometry: { type: 'Polygon', coordinates: [[...state.ring, state.ring[0]]] } });
    features.push({ type: 'Feature', properties: { role: 'line' }, geometry: { type: 'LineString', coordinates: [...state.ring, state.ring[0]] } });
  }
  if (state.kind === 'drawing') {
    if (state.points.length > 1) features.push({ type: 'Feature', properties: { role: 'line' }, geometry: { type: 'LineString', coordinates: state.points } });
    if (state.mode === 'polyline') {
      const last = state.points[state.points.length - 1];
      if (cursor) features.push({ type: 'Feature', properties: { role: 'live' }, geometry: { type: 'LineString', coordinates: [last, cursor] } });
      for (const p of state.points) features.push({ type: 'Feature', properties: { role: 'vertex' }, geometry: { type: 'Point', coordinates: p } });
    }
  }
  return { type: 'FeatureCollection', features };
}

export function addSketchLayers(map: MapLibreMap): void {
  if (map.getSource(SKETCH_SOURCE)) return;
  map.addSource(SKETCH_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({
    id: 'sketch-fill',
    type: 'fill',
    source: SKETCH_SOURCE,
    filter: ['==', ['get', 'role'], 'fill'],
    paint: { 'fill-color': SKETCH_COLOURS.fill, 'fill-opacity': 0.3 },
  });
  map.addLayer({
    id: 'sketch-line',
    type: 'line',
    source: SKETCH_SOURCE,
    filter: ['==', ['get', 'role'], 'line'],
    paint: { 'line-color': SKETCH_COLOURS.line, 'line-width': 3 },
  });
  map.addLayer({
    id: 'sketch-live',
    type: 'line',
    source: SKETCH_SOURCE,
    filter: ['==', ['get', 'role'], 'live'],
    paint: { 'line-color': SKETCH_COLOURS.live, 'line-width': 3, 'line-dasharray': [2, 2] },
  });
  map.addLayer({
    id: 'sketch-vertex',
    type: 'circle',
    source: SKETCH_SOURCE,
    filter: ['==', ['get', 'role'], 'vertex'],
    paint: { 'circle-radius': 5, 'circle-color': SKETCH_COLOURS.vertex, 'circle-stroke-color': SKETCH_COLOURS.line, 'circle-stroke-width': 2 },
  });
}

export function setSketchData(map: MapLibreMap, state: SketchState, cursor: Position | null): void {
  (map.getSource(SKETCH_SOURCE) as GeoJSONSource | undefined)?.setData(sketchCollection(state, cursor));
}

export function nearFirstVertex(map: MapLibreMap, first: Position, screen: { x: number; y: number }): boolean {
  const p = map.project(first);
  return Math.hypot(p.x - screen.x, p.y - screen.y) <= CLOSE_RADIUS_PX;
}
