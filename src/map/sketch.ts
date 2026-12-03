import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { EDGE_LABEL_TEXT_PX, edgeLabels, placeEdgeLabels, visibleEdgeLabels, type ScreenProjector, type ScreenUnprojector } from '../lib/sketch/edgeLabels';
import type { SketchState } from '../lib/sketch/state';
import { SKETCH_COLOURS } from '../theme';

export const SKETCH_SOURCE = 'sketch';
export const EDGE_LABEL_LAYER = 'sketch-edge-label';
const CLOSE_RADIUS_PX = 12;

type Role = 'fill' | 'line' | 'live' | 'vertex' | 'edgelabel';
interface SketchFeature {
  type: 'Feature';
  properties: { role: Role; text?: string; bearing?: number; live?: boolean; below?: boolean };
  geometry: { type: 'Polygon'; coordinates: Position[][] } | { type: 'LineString'; coordinates: Position[] } | { type: 'Point'; coordinates: Position };
}
interface SketchCollection {
  type: 'FeatureCollection';
  features: SketchFeature[];
}

function pushEdgeLabels(
  features: SketchFeature[],
  labels: ReturnType<typeof edgeLabels>,
  ring: Position[] | null,
  project?: ScreenProjector,
  unproject?: ScreenUnprojector,
): void {
  const placed = project && unproject ? placeEdgeLabels(labels, ring, project, unproject) : project ? visibleEdgeLabels(labels, project) : labels;
  for (const l of placed) {
    features.push({
      type: 'Feature',
      properties: { role: 'edgelabel', text: l.text, bearing: l.bearingDeg, live: l.live },
      geometry: { type: 'Point', coordinates: l.position },
    });
  }
}

interface StyleLayerLike {
  type: string;
  layout?: Record<string, unknown>;
}

export function basemapTextFont(layers: readonly StyleLayerLike[]): string[] | null {
  for (const layer of layers) {
    const font = layer.type === 'symbol' ? layer.layout?.['text-font'] : undefined;
    if (Array.isArray(font) && font.length > 0 && font.every((f) => typeof f === 'string')) return font as string[];
  }
  return null;
}

export function sketchCollection(state: SketchState, cursor: Position | null, project?: ScreenProjector, unproject?: ScreenUnprojector): SketchCollection {
  const features: SketchFeature[] = [];
  if (state.kind === 'closed') {
    if (!state.confirmed) features.push({ type: 'Feature', properties: { role: 'fill' }, geometry: { type: 'Polygon', coordinates: [[...state.ring, state.ring[0]]] } });
    features.push({ type: 'Feature', properties: { role: 'line' }, geometry: { type: 'LineString', coordinates: [...state.ring, state.ring[0]] } });
    pushEdgeLabels(features, edgeLabels(state.ring, null, true), state.ring, project, unproject);
  }
  if (state.kind === 'drawing') {
    if (state.points.length > 1) features.push({ type: 'Feature', properties: { role: 'line' }, geometry: { type: 'LineString', coordinates: state.points } });
    if (state.mode === 'polyline') {
      const last = state.points[state.points.length - 1];
      if (cursor) features.push({ type: 'Feature', properties: { role: 'live' }, geometry: { type: 'LineString', coordinates: [last, cursor] } });
      for (const p of state.points) features.push({ type: 'Feature', properties: { role: 'vertex' }, geometry: { type: 'Point', coordinates: p } });
      pushEdgeLabels(features, edgeLabels(state.points, cursor, false), null, project, unproject);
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
  const font = basemapTextFont(map.getStyle().layers);
  if (font) {
    map.addLayer({
      id: EDGE_LABEL_LAYER,
      type: 'symbol',
      source: SKETCH_SOURCE,
      filter: ['==', ['get', 'role'], 'edgelabel'],
      layout: {
        'text-field': ['get', 'text'],
        'text-font': font,
        'text-size': EDGE_LABEL_TEXT_PX,
        'text-rotate': ['get', 'bearing'],
        'text-rotation-alignment': 'map',
        'text-pitch-alignment': 'viewport',
        'text-offset': [0, 0],
        'text-keep-upright': true,
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: {
        'text-color': ['case', ['get', 'live'], SKETCH_COLOURS.live, SKETCH_COLOURS.labelText],
        'text-halo-color': SKETCH_COLOURS.labelHalo,
        'text-halo-width': 1.5,
        'text-halo-blur': 0.5,
      },
    });
  }
}

export function setSketchData(map: MapLibreMap, state: SketchState, cursor: Position | null): void {
  (map.getSource(SKETCH_SOURCE) as GeoJSONSource | undefined)?.setData(
    sketchCollection(
      state,
      cursor,
      (p) => map.project(p),
      (p) => {
        const ll = map.unproject([p.x, p.y]);
        return [ll.lng, ll.lat];
      },
    ),
  );
}

export function nearFirstVertex(map: MapLibreMap, first: Position, screen: { x: number; y: number }): boolean {
  const p = map.project(first);
  return Math.hypot(p.x - screen.x, p.y - screen.y) <= CLOSE_RADIUS_PX;
}
