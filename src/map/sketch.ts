import type { ExpressionSpecification, FilterSpecification, GeoJSONSource, LayerSpecification, Map as MapLibreMap } from 'maplibre-gl';
import type { PolygonGeometry, Position } from '../lib/geo';
import { EDGE_LABEL_TEXT_PX, edgeLabels, placeEdgeLabels, visibleEdgeLabels, type ScreenProjector, type ScreenUnprojector } from '../lib/sketch/edgeLabels';
import type { RingHidden } from '../lib/sketch/facing';
import type { EdgePull, SketchState } from '../lib/sketch/state';
import { guideLine, type OrthoSnap } from '../lib/sketch/orthoSnap';
import { SKETCH_COLOURS, SKETCH_STYLE } from '../theme';
import { MASS_LAYER, polygonOf } from './mass';
import { syncEdgeOverlay } from './edgeOverlay';
import { hiddenFor } from './hidden';
import { removeSnapPill, showSnapPill } from './snapPill';

export const SKETCH_SOURCE = 'sketch';
export const EDGE_LABEL_LAYER = 'sketch-edge-label';
export const SELECTED_EDGE_LABEL_LAYER = 'sketch-edge-label-selected';
export const FILL_LAYER = 'sketch-fill';
const CLOSE_RADIUS_PX = 12;

type Role = 'fill' | 'casing' | 'line' | 'live' | 'waiting' | 'vertex' | 'edgelabel' | 'guide';
export type SnapView = Pick<OrthoSnap, 'kind' | 'edge'>;
interface SketchFeature {
  type: 'Feature';
  properties: { role: Role; text?: string; bearing?: number; live?: boolean; flipped?: boolean; confirmed?: boolean; selected?: boolean };
  geometry: { type: 'Polygon'; coordinates: Position[][] } | { type: 'LineString'; coordinates: Position[] } | { type: 'Point'; coordinates: Position };
}
interface SketchCollection {
  type: 'FeatureCollection';
  features: SketchFeature[];
}

function pulledEdges(pull: EdgePull | undefined, n: number): number[] {
  if (!pull) return [];
  return pull.kind === 'vertex' ? [(pull.vertex + n - 1) % n, pull.vertex] : [pull.edge];
}

function pushEdgeLabels(
  features: SketchFeature[],
  labels: ReturnType<typeof edgeLabels>,
  ring: Position[] | null,
  project?: ScreenProjector,
  unproject?: ScreenUnprojector,
  parcel: PolygonGeometry | null = null,
  selectedEdge: number | null = null,
): void {
  const placed = project && unproject ? placeEdgeLabels(labels, ring, project, unproject, parcel, selectedEdge) : project ? visibleEdgeLabels(labels, project) : labels;
  for (const l of placed) {
    features.push({
      type: 'Feature',
      properties: { role: 'edgelabel', text: l.text, bearing: l.bearingDeg, live: l.live, flipped: !!l.flipped, selected: !!l.selected },
      geometry: { type: 'Point', coordinates: l.position },
    });
  }
}

interface StyleLayerLike {
  type: string;
  layout?: Record<string, unknown>;
}

const isItalic = (name: string) => /italic|oblique/i.test(name);
const isRegular = (name: string) => /regular/i.test(name);

export function basemapTextFont(layers: readonly StyleLayerLike[]): string[] | null {
  const stacks: string[][] = [];
  for (const layer of layers) {
    const font = layer.type === 'symbol' ? layer.layout?.['text-font'] : undefined;
    if (Array.isArray(font) && font.length > 0 && font.every((f) => typeof f === 'string') && !font.some(isItalic)) stacks.push(font as string[]);
  }
  return stacks.find((stack) => stack.every(isRegular)) ?? stacks[0] ?? null;
}

export function sketchCollection(state: SketchState, cursor: Position | null, project?: ScreenProjector, unproject?: ScreenUnprojector, snap: SnapView | null = null, parcel: PolygonGeometry | null = null, hidden: RingHidden | null = null): SketchCollection {
  const features: SketchFeature[] = [];
  if (state.kind === 'closed') {
    if (!state.confirmed) features.push({ type: 'Feature', properties: { role: 'fill' }, geometry: { type: 'Polygon', coordinates: polygonOf(state.ring, state.holes) } });
    for (const ring of [state.ring, ...(state.holes ?? [])]) {
      const outline: SketchFeature['geometry'] = { type: 'LineString', coordinates: [...ring, ring[0]] };
      if (!state.confirmed) features.push({ type: 'Feature', properties: { role: 'casing' }, geometry: outline });
      features.push({ type: 'Feature', properties: state.confirmed ? { role: 'line', confirmed: true } : { role: 'line' }, geometry: outline });
    }
    const selected = state.confirmed && state.selectedEdge !== undefined && !hidden?.edges[state.selectedEdge] ? state.selectedEdge : null;
    const pulled = pulledEdges(state.pull, state.ring.length);
    pushEdgeLabels(features, edgeLabels(state.ring, null, true).filter((l) => l.edge === undefined || !pulled.includes(l.edge)), state.ring, project, unproject, parcel, selected);
  }
  if (state.kind === 'drawing') {
    if (state.box) {
      const outline: SketchFeature['geometry'] = { type: 'LineString', coordinates: [...state.box.footprint, state.box.footprint[0]] };
      features.push({ type: 'Feature', properties: { role: 'casing' }, geometry: outline });
      features.push({ type: 'Feature', properties: { role: 'waiting' }, geometry: outline });
    }
    if (state.points.length > 1) {
      const path: SketchFeature['geometry'] = { type: 'LineString', coordinates: state.points };
      features.push({ type: 'Feature', properties: { role: 'casing' }, geometry: path });
      features.push({ type: 'Feature', properties: { role: 'line' }, geometry: path });
    }
    if (state.mode === 'polyline') {
      const last = state.points[state.points.length - 1];
      if (cursor) features.push({ type: 'Feature', properties: { role: 'live' }, geometry: { type: 'LineString', coordinates: [last, cursor] } });
      if (cursor && snap?.kind && snap.edge) {
        features.push({ type: 'Feature', properties: { role: 'guide' }, geometry: { type: 'LineString', coordinates: guideLine(snap.edge) } });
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
  const beforeId = map.getLayer(MASS_LAYER) ? MASS_LAYER : undefined;
  const add = (layer: LayerSpecification) => map.addLayer(layer, beforeId);
  const role = (r: Role): FilterSpecification => ['==', ['get', 'role'], r];
  add({
    id: FILL_LAYER,
    type: 'fill',
    source: SKETCH_SOURCE,
    filter: role('fill'),
    paint: { 'fill-color': SKETCH_COLOURS.fill, 'fill-opacity': SKETCH_STYLE.fillOpacity },
  });
  add({
    id: 'sketch-guide-casing',
    type: 'line',
    source: SKETCH_SOURCE,
    filter: role('guide'),
    paint: { 'line-color': SKETCH_COLOURS.casing, 'line-width': SKETCH_STYLE.guideCasingWidth, 'line-opacity': SKETCH_STYLE.guideCasingOpacity },
  });
  add({
    id: 'sketch-guide',
    type: 'line',
    source: SKETCH_SOURCE,
    filter: role('guide'),
    paint: {
      'line-color': SKETCH_COLOURS.guide,
      'line-width': SKETCH_STYLE.guideWidth,
      'line-dasharray': SKETCH_STYLE.guideDash,
      'line-opacity': SKETCH_STYLE.guideOpacity,
    },
  });
  add({
    id: 'sketch-line-casing',
    type: 'line',
    source: SKETCH_SOURCE,
    filter: role('casing'),
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': SKETCH_COLOURS.casing, 'line-width': SKETCH_STYLE.casingWidth },
  });
  add({
    id: 'sketch-line',
    type: 'line',
    source: SKETCH_SOURCE,
    filter: role('line'),
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': ['case', ['==', ['get', 'confirmed'], true], SKETCH_COLOURS.confirmedLine, SKETCH_COLOURS.line], 'line-width': SKETCH_STYLE.lineWidth },
  });
  add({
    id: 'sketch-waiting',
    type: 'line',
    source: SKETCH_SOURCE,
    filter: role('waiting'),
    layout: { 'line-join': 'round' },
    paint: { 'line-color': SKETCH_COLOURS.waiting, 'line-width': SKETCH_STYLE.waitingWidth, 'line-dasharray': SKETCH_STYLE.waitingDash },
  });
  add({
    id: 'sketch-live-casing',
    type: 'line',
    source: SKETCH_SOURCE,
    filter: role('live'),
    paint: { 'line-color': SKETCH_COLOURS.casing, 'line-width': SKETCH_STYLE.liveCasingWidth, 'line-opacity': SKETCH_STYLE.liveCasingOpacity },
  });
  add({
    id: 'sketch-live',
    type: 'line',
    source: SKETCH_SOURCE,
    filter: role('live'),
    paint: { 'line-color': SKETCH_COLOURS.live, 'line-width': SKETCH_STYLE.liveWidth, 'line-dasharray': SKETCH_STYLE.liveDash },
  });
  add({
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
  if (font) add(edgeLabelLayer(EDGE_LABEL_LAYER, font, ['!=', ['get', 'selected'], true], ['case', ['==', ['get', 'flipped'], true], SKETCH_STYLE.flippedLabelHaloWidth, SKETCH_STYLE.labelHaloWidth]));
}

function edgeLabelLayer(id: string, font: string[], selected: ExpressionSpecification, haloWidth: ExpressionSpecification | number): LayerSpecification {
  return {
    id,
    type: 'symbol',
    source: SKETCH_SOURCE,
    filter: ['all', ['==', ['get', 'role'], 'edgelabel'], selected],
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
      'text-color': SKETCH_COLOURS.labelText,
      'text-halo-color': SKETCH_COLOURS.labelHalo,
      'text-halo-width': haloWidth,
      'text-halo-blur': SKETCH_STYLE.labelHaloBlur,
    },
  };
}

export function addSelectedEdgeLabelLayer(map: MapLibreMap): void {
  if (map.getLayer(SELECTED_EDGE_LABEL_LAYER) || !map.getSource(SKETCH_SOURCE)) return;
  const font = basemapTextFont(map.getStyle().layers);
  if (font) map.addLayer(edgeLabelLayer(SELECTED_EDGE_LABEL_LAYER, font, ['==', ['get', 'selected'], true], SKETCH_STYLE.selectedLabelHaloWidth));
}

export const sketchFillOpacity = (state: SketchState) =>
  state.kind === 'closed' && state.confirmed ? SKETCH_STYLE.confirmedFillOpacity : SKETCH_STYLE.fillOpacity;

export function setSketchData(map: MapLibreMap, state: SketchState, cursor: Position | null, snap: SnapView | null = null, parcel: PolygonGeometry | null = null): void {
  const hidden = hiddenFor(map, state);
  if (map.getLayer(FILL_LAYER)) map.setPaintProperty(FILL_LAYER, 'fill-opacity', sketchFillOpacity(state));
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
      parcel,
      hidden,
    ),
  );
  syncSnapPill(map, state, cursor, snap);
  syncEdgeOverlay(map, state, hidden);
}

export function syncSnapPill(map: MapLibreMap, state: SketchState, cursor: Position | null, snap: SnapView | null): void {
  if (state.kind === 'drawing' && state.mode === 'polyline' && cursor && snap?.kind) showSnapPill(map, cursor, snap.kind);
  else removeSnapPill(map);
}

export function nearFirstVertex(map: MapLibreMap, first: Position, screen: { x: number; y: number }): boolean {
  const p = map.project(first);
  return Math.hypot(p.x - screen.x, p.y - screen.y) <= CLOSE_RADIUS_PX;
}