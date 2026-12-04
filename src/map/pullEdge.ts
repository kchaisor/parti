import type { PolygonGeometry, Position } from '../lib/geo';
import { hasModifier, isPrimaryButton, startsPull } from '../lib/sketch/keys';
import { canPushPullEdge, hitTestEdge } from '../lib/sketch/pushPull';
import type { SketchAction, SketchState } from '../lib/sketch/state';
import { EDGE_HIT_RADIUS_PX } from '../lib/sketch/tolerances';
import { EDGE_HIGHLIGHT_COLOURS, EDGE_HIGHLIGHT_STYLE } from '../theme';

export const EDGE_HIGHLIGHT_SOURCE = 'edge-highlight';
export const EDGE_HIGHLIGHT_CASING_LAYER = 'edge-highlight-casing';
export const EDGE_HIGHLIGHT_LAYER = 'edge-highlight-line';

export type HighlightTone = 'hover' | 'selected' | 'clamped';

interface HighlightFeature {
  type: 'Feature';
  properties: { tone: HighlightTone; edge: number };
  geometry: { type: 'LineString'; coordinates: Position[] };
}
interface HighlightCollection {
  type: 'FeatureCollection';
  features: HighlightFeature[];
}

export const toneColourExpression = ['match', ['get', 'tone'], 'clamped', EDGE_HIGHLIGHT_COLOURS.clamped, 'hover', EDGE_HIGHLIGHT_COLOURS.hover, EDGE_HIGHLIGHT_COLOURS.selected];

export function edgeHighlightCollection(state: SketchState, hover: number | null): HighlightCollection {
  const features: HighlightFeature[] = [];
  if (state.kind === 'closed' && state.confirmed) {
    const line = (edge: number, tone: HighlightTone) => {
      const a = state.ring[edge];
      const b = state.ring[(edge + 1) % state.ring.length];
      if (a && b) features.push({ type: 'Feature', properties: { tone, edge }, geometry: { type: 'LineString', coordinates: [a, b] } });
    };
    if (state.selectedEdge !== undefined) line(state.selectedEdge, state.pull && state.pull.clamped !== 'none' ? 'clamped' : 'selected');
    if (hover !== null && hover !== state.selectedEdge && !state.pull) line(hover, 'hover');
  }
  return { type: 'FeatureCollection', features };
}

interface MapMouse {
  lngLat: { lng: number; lat: number };
  point: { x: number; y: number };
  originalEvent?: { button?: number; ctrlKey?: boolean; shiftKey?: boolean; metaKey?: boolean; altKey?: boolean };
}

export interface PullMap {
  on(type: 'mousedown' | 'mousemove', fn: (e: MapMouse) => void): unknown;
  off(type: 'mousedown' | 'mousemove', fn: (e: MapMouse) => void): unknown;
  project(p: Position): { x: number; y: number };
  unproject(p: [number, number]): { lng: number; lat: number };
  getCanvas(): { style: { cursor: string } };
  getCanvasContainer(): { getBoundingClientRect(): { left: number; top: number } };
  getSource(id: string): unknown;
  dragPan: { enable(): void; disable(): void };
}

interface Layered {
  getSource(id: string): unknown;
  getLayer(id: string): unknown;
  addSource(id: string, spec: unknown): unknown;
  addLayer(layer: unknown): unknown;
}

export function addPullEdgeLayers(map: Layered): void {
  if (!map.getSource(EDGE_HIGHLIGHT_SOURCE)) map.addSource(EDGE_HIGHLIGHT_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  if (!map.getLayer(EDGE_HIGHLIGHT_CASING_LAYER)) {
    map.addLayer({
      id: EDGE_HIGHLIGHT_CASING_LAYER,
      type: 'line',
      source: EDGE_HIGHLIGHT_SOURCE,
      layout: { 'line-cap': 'round' },
      paint: { 'line-color': EDGE_HIGHLIGHT_COLOURS.casing, 'line-width': EDGE_HIGHLIGHT_STYLE.casingWidth, 'line-opacity': EDGE_HIGHLIGHT_STYLE.casingOpacity },
    });
  }
  if (!map.getLayer(EDGE_HIGHLIGHT_LAYER)) {
    map.addLayer({
      id: EDGE_HIGHLIGHT_LAYER,
      type: 'line',
      source: EDGE_HIGHLIGHT_SOURCE,
      layout: { 'line-cap': 'round' },
      paint: { 'line-color': toneColourExpression, 'line-width': EDGE_HIGHLIGHT_STYLE.lineWidth },
    });
  }
}

export function setEdgeHighlight(map: Pick<PullMap, 'getSource'>, state: SketchState, hover: number | null): void {
  (map.getSource(EDGE_HIGHLIGHT_SOURCE) as { setData(d: unknown): void } | undefined)?.setData(edgeHighlightCollection(state, hover));
}

type Target = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;

export interface PullEdgeOptions {
  map: PullMap;
  getState: () => SketchState;
  getParcel: () => PolygonGeometry | null;
  dispatch: (action: SketchAction) => void;
  win?: Target;
}

export interface PullEdgeHandle {
  detach: () => void;
  sync: () => void;
}

export function attachPullEdge({ map, getState, getParcel, dispatch, win = window }: PullEdgeOptions): PullEdgeHandle {
  let hover: number | null = null;
  let pulling = false;
  let secondaryDown = 0;

  const editable = () => {
    const s = getState();
    return s.kind === 'closed' && s.confirmed ? s : null;
  };
  const hitAt = (point: { x: number; y: number }): number | null => {
    const s = editable();
    return s ? hitTestEdge(s.ring.map((p) => map.project(p)), point, EDGE_HIT_RADIUS_PX) : null;
  };
  const sync = () => {
    const s = editable();
    if (!s || (hover !== null && hover >= s.ring.length)) hover = null;
    setEdgeHighlight(map, getState(), pulling ? null : hover);
    if (s || pulling) map.getCanvas().style.cursor = pulling ? 'grabbing' : hover !== null ? 'grab' : '';
  };
  const setHover = (next: number | null) => {
    if (next === hover) return;
    hover = next;
    sync();
  };
  const finish = (action: 'pullEnd' | 'pullCancel') => {
    pulling = false;
    map.dragPan.enable();
    dispatch({ type: action });
    sync();
  };

  const onMapDown = (e: MapMouse) => {
    if (!startsPull(e.originalEvent) || pulling) return;
    const s = editable();
    if (!s || s.pull) return;
    const edge = hitAt(e.point);
    if (edge === null || !canPushPullEdge(s.ring, edge)) return;
    pulling = true;
    hover = null;
    map.dragPan.disable();
    dispatch({ type: 'pullStart', edge, point: [e.lngLat.lng, e.lngLat.lat] });
    sync();
  };
  const onMapMove = (e: MapMouse) => {
    if (pulling) return;
    setHover(hasModifier(e.originalEvent) ? null : hitAt(e.point));
  };
  const onWinDown = (ev: Event) => {
    if (!isPrimaryButton(ev as MouseEvent)) secondaryDown++;
  };
  const onWinMove = (ev: Event) => {
    if (!pulling || secondaryDown > 0) return;
    const e = ev as MouseEvent;
    const r = map.getCanvasContainer().getBoundingClientRect();
    const ll = map.unproject([e.clientX - r.left, e.clientY - r.top]);
    if (!Number.isFinite(ll.lng) || !Number.isFinite(ll.lat)) return;
    dispatch({ type: 'pullMove', point: [ll.lng, ll.lat], parcel: getParcel() });
  };
  const onWinUp = (ev: Event) => {
    if (!isPrimaryButton(ev as MouseEvent)) {
      secondaryDown = Math.max(0, secondaryDown - 1);
      return;
    }
    if (pulling) finish('pullEnd');
  };
  const onBlur = () => {
    secondaryDown = 0;
    if (pulling) finish('pullCancel');
  };
  const onKey = (ev: Event) => {
    if ((ev as KeyboardEvent).key !== 'Escape') return;
    if (pulling) finish('pullCancel');
    else if (editable()?.selectedEdge !== undefined) dispatch({ type: 'selectEdge', edge: null });
  };

  map.on('mousedown', onMapDown);
  map.on('mousemove', onMapMove);
  win.addEventListener('mousedown', onWinDown);
  win.addEventListener('mousemove', onWinMove);
  win.addEventListener('mouseup', onWinUp);
  win.addEventListener('blur', onBlur);
  win.addEventListener('keydown', onKey);

  const detach = () => {
    map.off('mousedown', onMapDown);
    map.off('mousemove', onMapMove);
    win.removeEventListener('mousedown', onWinDown);
    win.removeEventListener('mousemove', onWinMove);
    win.removeEventListener('mouseup', onWinUp);
    win.removeEventListener('blur', onBlur);
    win.removeEventListener('keydown', onKey);
    if (pulling) {
      pulling = false;
      map.dragPan.enable();
      dispatch({ type: 'pullCancel' });
    }
  };
  return { detach, sync };
}
