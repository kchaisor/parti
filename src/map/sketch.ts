import type { FilterSpecification, GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { EDGE_LABEL_TEXT_PX, edgeLabels, placeEdgeLabels, visibleEdgeLabels, type ScreenProjector, type ScreenUnprojector } from '../lib/sketch/edgeLabels';
import type { SketchState } from '../lib/sketch/state';
import { guideLine, SNAP_MARK_TEXT, type OrthoSnap } from '../lib/sketch/orthoSnap';
import { SKETCH_COLOURS, SKETCH_STYLE } from '../theme';

export const SKETCH_SOURCE = 'sketch';
export const EDGE_LABEL_LAYER = 'sketch-edge-label';
export const SNAP_MARK_LAYER = 'sketch-snap-mark';
const CLOSE_RADIUS_PX = 12;

type Role = 'fill' | 'line' | 'live' | 'vertex' | 'edgelabel' | 'guide' | 'snapmark';
export type SnapView = Pick<OrthoSnap, 'kind' | 'edge'>;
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

export function sketchCollection(state: SketchState, cursor: Position | null, project?: ScreenProjector, unproject?: ScreenUnprojector, snap: SnapView | null = null): SketchCollection {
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
      if (cursor && snap?.kind && snap.edge) {
        features.push({ type: 'Feature', properties: { role: 'guide' }, geometry: { type: 'LineString', coordinates: guideLine(snap.edge) } });
        features.push({ type: 'Feature', properties: { role: 'snapmark', text: SNAP_MARK_TEXT[snap.kind] }, geometry: { type: 'Point', coordinates: cursor } });
      }
      for (const p of state.points) features.push({ type: 'Feature', properties: { role: 'vertex' }, geometry: { type: 'Point', coordinates: p } });
      pushEdgeLabels(features, edgeLabels(state.points, cursor, false), null, project, unproject);
    }
  }
  return { type: 'FeatureCollection', features };
}

export function addSketchLayers(map: MapLibreMap): void {
  if (map.getSource(SKETCH_SOURCE)) return;
  map.addSource(SKETCH_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  const role = (r: Role): FilterSpecification => ['==', ['get', 'role'], r];
  map.addLayer({
    id: 'sketch-fill',
    type: 'fill',
    source: SKETCH_SOURCE,
    filter: role('fill'),
    paint: { 'fill-color': SKETCH_COLOURS.fill, 'fill-opacity': SKETCH_STYLE.fillOpacity },
  });
  map.addLayer({
    id: 'sketch-guide-casing',
    type: 'line',
    source: SKETCH_SOURCE,
    filter: role('guide'),
    paint: { 'line-color': SKETCH_COLOURS.casing, 'line-width': SKETCH_STYLE.guideCasingWidth },
  });
  map.addLayer({
    id: 'sketch-guide',
    type: 'line',
    source: SKETCH_SOURCE,
    filter: role('guide'),
    paint: { 'line-color': SKETCH_COLOURS.guide, 'line-width': SKETCH_STYLE.guideWidth, 'line-dasharray': [4, 3] },
  });
  map.addLayer({
    id: 'sketch-line-casing',
    type: 'line',
    source: SKETCH_SOURCE,
    filter: role('line'),
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': SKETCH_COLOURS.casing, 'line-width': SKETCH_STYLE.casingWidth },
  });
  map.addLayer({
    id: 'sketch-line',
    type: 'line',
    source: SKETCH_SOURCE,
    filter: role('line'),
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': SKETCH_COLOURS.line, 'line-width': SKETCH_STYLE.lineWidth },
  });
  map.addLayer({
    id: 'sketch-live-casing',
    type: 'line',
    source: SKETCH_SOURCE,
    filter: role('live'),
    paint: { 'line-color': SKETCH_COLOURS.casing, 'line-width': SKETCH_STYLE.casingWidth },
  });
  map.addLayer({
    id: 'sketch-live',
    type: 'line',
    source: SKETCH_SOURCE,
    filter: role('live'),
    paint: { 'line-color': SKETCH_COLOURS.live, 'line-width': SKETCH_STYLE.lineWidth, 'line-dasharray': [2, 2] },
  });
  map.addLayer({
    id: 'sketch-vertex',
    type: 'circle',
    source: SKETCH_SOURCE,
    filter: role('vertex'),
    paint: {
      'circle-radius': SKETCH_STYLE.vertexRadius,
      'circle-color': SKETCH_COLOURS.vertex,
      'circle-stroke-color': SKETCH_COLOURS.vertexStroke,
      'circle-stroke-width': SKETCH_STYLE.vertexStrokeWidth,
    },
  });
  const font = basemapTextFont(map.getStyle().layers);
  if (font) {
    const halo = { 'text-halo-color': SKETCH_COLOURS.labelHalo, 'text-halo-width': SKETCH_STYLE.labelHaloWidth, 'text-halo-blur': SKETCH_STYLE.labelHaloBlur };
    map.addLayer({
      id: SNAP_MARK_LAYER,
      type: 'symbol',
      source: SKETCH_SOURCE,
      filter: role('snapmark'),
      layout: {
        'text-field': ['get', 'text'],
        'text-font': font,
        'text-size': SKETCH_STYLE.snapMarkSizePx,
        'text-anchor': 'bottom-left',
        'text-offset': [0.8, -0.8],
        'text-pitch-alignment': 'viewport',
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: { 'text-color': SKETCH_COLOURS.snapMarkText, ...halo },
    });
    map.addLayer({
      id: EDGE_LABEL_LAYER,
      type: 'symbol',
      source: SKETCH_SOURCE,
      filter: role('edgelabel'),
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
      paint: { 'text-color': ['case', ['get', 'live'], SKETCH_COLOURS.liveLabelText, SKETCH_COLOURS.labelText], ...halo },
    });
  }
}

export function setSketchData(map: MapLibreMap, state: SketchState, cursor: Position | null, snap: SnapView | null = null): void {
  (map.getSource(SKETCH_SOURCE) as GeoJSONSource | undefined)?.setData(
    sketchCollection(
      state,
      cursor,
      (p) => map.project(p),
      (p) => {
        const ll = map.unproject([p.x, p.y]);
        return [ll.lng, ll.lat];
      },
      snap,
    ),
  );
}

export function nearFirstVertex(map: MapLibreMap, first: Position, screen: { x: number; y: number }): boolean {
  const p = map.project(first);
  return Math.hypot(p.x - screen.x, p.y - screen.y) <= CLOSE_RADIUS_PX;
}
