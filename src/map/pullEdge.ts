import type { PolygonGeometry, Position } from '../lib/geo';
import { hasModifier, isPrimaryButton, startsPull } from '../lib/sketch/keys';
import { editCursor } from '../lib/sketch/edgeScreen';
import { editHitKey, hitTestEdit, type EditHit } from '../lib/sketch/editHit';
import { canPushPullEdge } from '../lib/sketch/pushPull';
import type { SketchAction, SketchState } from '../lib/sketch/state';
import type { SetbackLot } from '../lib/sketch/pullLimits';
import { DRAPED } from './draped';
import { setParcelHoverLocked } from './hover';
import { setOverlayHoverVertex } from './edgeOverlay';
import type { DirectGesture } from './touchInput';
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

const byTone = (hover: unknown, selected: unknown, clamped: unknown) => ['match', ['get', 'tone'], 'clamped', clamped, 'hover', hover, selected];

export const toneColourExpression = byTone(EDGE_HIGHLIGHT_COLOURS.hover, EDGE_HIGHLIGHT_COLOURS.selected, EDGE_HIGHLIGHT_COLOURS.clamped);
export const toneWidthExpression = byTone(EDGE_HIGHLIGHT_STYLE.hoverWidth, EDGE_HIGHLIGHT_STYLE.selectedWidth, EDGE_HIGHLIGHT_STYLE.clampedWidth);
export const toneOpacityExpression = byTone(EDGE_HIGHLIGHT_STYLE.hoverOpacity, EDGE_HIGHLIGHT_STYLE.lineOpacity, EDGE_HIGHLIGHT_STYLE.lineOpacity);
export const casingWidthExpression = byTone(0, EDGE_HIGHLIGHT_STYLE.casingWidth, EDGE_HIGHLIGHT_STYLE.casingWidth);
export const casingOpacityExpression = byTone(0, EDGE_HIGHLIGHT_STYLE.casingOpacity, EDGE_HIGHLIGHT_STYLE.casingOpacity);

export function edgeHighlightCollection(state: SketchState, hover: number | null): HighlightCollection {
  const features: HighlightFeature[] = [];
  if (state.kind === 'closed' && state.confirmed) {
    const line = (edge: number, tone: HighlightTone) => {
      const a = state.ring[edge];
      const b = state.ring[(edge + 1) % state.ring.length];
      if (a && b) features.push({ type: 'Feature', properties: { tone, edge }, geometry: { type: 'LineString', coordinates: [a, b] } });
    };
    const tone = state.pull && state.pull.clamped !== 'none' ? 'clamped' : 'selected';
    const n = state.ring.length;
    if (state.selectedEdge !== undefined) line(state.selectedEdge, tone);
    if (state.selectedVertex !== undefined) {
      line((state.selectedVertex + n - 1) % n, tone);
      line(state.selectedVertex, tone);
    }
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
  if (!map.getSource(EDGE_HIGHLIGHT_SOURCE)) map.addSource(EDGE_HIGHLIGHT_SOURCE, { ...DRAPED, data: { type: 'FeatureCollection', features: [] } });
  if (!map.getLayer(EDGE_HIGHLIGHT_CASING_LAYER)) {
    map.addLayer({
      id: EDGE_HIGHLIGHT_CASING_LAYER,
      type: 'line',
      source: EDGE_HIGHLIGHT_SOURCE,
      layout: { 'line-cap': 'round' },
      paint: { 'line-color': EDGE_HIGHLIGHT_COLOURS.casing, 'line-width': casingWidthExpression, 'line-opacity': casingOpacityExpression },
    });
  }
  if (!map.getLayer(EDGE_HIGHLIGHT_LAYER)) {
    map.addLayer({
      id: EDGE_HIGHLIGHT_LAYER,
      type: 'line',
      source: EDGE_HIGHLIGHT_SOURCE,
      layout: { 'line-cap': 'round' },
      paint: { 'line-color': toneColourExpression, 'line-width': toneWidthExpression, 'line-opacity': toneOpacityExpression },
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
  /** What the setbacks depend on. Left out, a pull stops only at the boundary and other buildings. */
  getSetbacks?: () => SetbackLot;
  dispatch: (action: SketchAction) => void;
  win?: Target;
  /** Skip mouse events the browser makes up after a finger or Pencil touch. */
  ignoreMouse?: () => boolean;
}

export interface PullEdgeHandle {
  detach: () => void;
  sync: () => void;
  /** Start a Pencil or finger pull at this point, if an edge or corner is there. */
  begin: (point: { x: number; y: number }) => DirectGesture | null;
  /** Whether a pull would start here. */
  hits: (point: { x: number; y: number }, touch: boolean) => boolean;
}

export function attachPullEdge({ map, getState, getParcel, getSetbacks, dispatch, win = window, ignoreMouse = () => false }: PullEdgeOptions): PullEdgeHandle {
  let hover: EditHit | null = null;
  let pulling = false;
  let direct = false;
  let secondaryDown = 0;

  const editable = () => {
    const s = getState();
    return s.kind === 'closed' && s.confirmed && !s.splitting && !s.opening && !s.arranging && !s.placing && !s.landscaping ? s : null;
  };
  const hitAt = (point: { x: number; y: number }, touch = false): EditHit | null => {
    const s = editable();
    return s ? hitTestEdit(s.ring.map((p) => map.project(p)), point, touch) : null;
  };
  const hoverEdge = () => (hover && hover.kind !== 'vertex' ? hover.edge : null);
  const sync = () => {
    const s = editable();
    if (!s && hover) {
      hover = null;
      map.getCanvas().style.cursor = '';
    }
    setOverlayHoverVertex(map as never, !pulling && hover?.kind === 'vertex' ? hover.vertex : null);
    setEdgeHighlight(map, getState(), pulling ? null : hoverEdge());
    applyCursor();
  };
  const applyCursor = () => {
    const s = editable();
    if (!s && !pulling) return;
    const hovered = s && hover ? editCursor(s.ring.map((p) => map.project(p)), hover) : null;
    map.getCanvas().style.cursor = pulling ? 'grabbing' : hovered ?? '';
  };
  const setHover = (next: EditHit | null) => {
    if (editHitKey(next) === editHitKey(hover)) {
      if (next !== null) applyCursor();
      return;
    }
    hover = next;
    sync();
  };
  const finish = (action: 'pullEnd' | 'pullCancel') => {
    pulling = false;
    direct = false;
    setParcelHoverLocked(map, false);
    map.dragPan.enable();
    dispatch({ type: action });
    sync();
  };

  const start = (at: { x: number; y: number }, point: Position, touch: boolean): boolean => {
    const s = editable();
    if (!s || s.pull || pulling) return false;
    const hit = hitAt(at, touch);
    if (!hit || (hit.kind === 'parallel' && !canPushPullEdge(s.ring, hit.edge))) return false;
    pulling = true;
    hover = null;
    setParcelHoverLocked(map, true);
    map.dragPan.disable();
    if (hit.kind === 'vertex') dispatch({ type: 'pullStart', kind: 'vertex', vertex: hit.vertex, point });
    else if (hit.kind === 'hinge') dispatch({ type: 'pullStart', kind: 'hinge', edge: hit.edge, vertex: hit.vertex, point });
    else dispatch({ type: 'pullStart', kind: 'parallel', edge: hit.edge, point });
    sync();
    return true;
  };
  const moveTo = (x: number, y: number) => {
    const ll = map.unproject([x, y]);
    if (!Number.isFinite(ll.lng) || !Number.isFinite(ll.lat)) return;
    dispatch({ type: 'pullMove', point: [ll.lng, ll.lat], parcel: getParcel(), ...(getSetbacks ? { setbacks: getSetbacks() } : {}) });
  };
  const begin = (at: { x: number; y: number }): DirectGesture | null => {
    const ll = map.unproject([at.x, at.y]);
    if (!start(at, [ll.lng, ll.lat], true)) return null;
    direct = true;
    const ifPulling = (fn: () => void) => () => {
      if (pulling && direct) fn();
    };
    return {
      move: (points) => {
        const p = points[points.length - 1];
        if (pulling && direct && p) moveTo(p.x, p.y);
      },
      end: ifPulling(() => finish('pullEnd')),
      cancel: ifPulling(() => finish('pullCancel')),
    };
  };

  const onMapDown = (e: MapMouse) => {
    if (!startsPull(e.originalEvent) || ignoreMouse()) return;
    start(e.point, [e.lngLat.lng, e.lngLat.lat], false);
  };
  const onMapMove = (e: MapMouse) => {
    if (pulling || ignoreMouse()) return;
    setHover(hasModifier(e.originalEvent) ? null : hitAt(e.point));
  };
  const onWinDown = (ev: Event) => {
    if (!isPrimaryButton(ev as MouseEvent)) secondaryDown++;
  };
  const onWinMove = (ev: Event) => {
    if (!pulling || direct || secondaryDown > 0) return;
    const e = ev as MouseEvent;
    const r = map.getCanvasContainer().getBoundingClientRect();
    moveTo(e.clientX - r.left, e.clientY - r.top);
  };
  const onWinUp = (ev: Event) => {
    if (!isPrimaryButton(ev as MouseEvent)) {
      secondaryDown = Math.max(0, secondaryDown - 1);
      return;
    }
    if (pulling && !direct) finish('pullEnd');
  };
  const onBlur = () => {
    secondaryDown = 0;
    if (pulling) finish('pullCancel');
  };
  const onKey = (ev: Event) => {
    if ((ev as KeyboardEvent).key !== 'Escape') return;
    if (pulling) finish('pullCancel');
    else {
      const s = editable();
      if (s && (s.selectedEdge !== undefined || s.selectedVertex !== undefined)) dispatch({ type: 'selectEdge', edge: null });
    }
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
      setParcelHoverLocked(map, false);
      map.dragPan.enable();
      dispatch({ type: 'pullCancel' });
    }
  };
  return { detach, sync, begin, hits: (point, touch) => hitAt(point, touch) !== null };
}
