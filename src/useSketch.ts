import { useEffect, useMemo, useReducer, useRef, useState, type RefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { PolygonGeometry } from './lib/geo';
import { boxStoreys, type ScreenPx } from './lib/sketch/boxSketch';
import { captureStroke, interpretSketch, type CapturedStroke } from './lib/sketch/sketch3d';
import { DEFAULT_FLOOR_HEIGHT_M } from './lib/sketch/mass';
import { footprintOf, type Footprint } from './lib/sketch/clip';
import { backspaceUndoes, isPrimaryButton, isTextEntry } from './lib/sketch/keys';
import { AXIS_FRAME, measureSketch, type Measure } from './lib/sketch/measure';
import { streetEdgeBearing, type StreetEdge } from './lib/sketch/streetEdge';
import { initialSketch, sketchReducer, type SketchState } from './lib/sketch/state';
import { orthoSnap, type OrthoSnap } from './lib/sketch/orthoSnap';
import { SNAP_ORTHO_TOLERANCE_DEG } from './lib/sketch/tolerances';
import { addDrawingLayers } from './map/drawingLayers';
import { attachMassView, setMassData } from './map/mass';
import { attachPullEdge, type PullEdgeHandle, type PullMap } from './map/pullEdge';
import { nearFirstVertex, setSketchData } from './map/sketch';
import { removeEdgeOverlay } from './map/edgeOverlay';
import { removeSnapPill } from './map/snapPill';
import { hideUpright, showUpright } from './map/boxOverlay';
import { hiddenFor } from './map/hidden';
import { boxView, emptyPen, isTilted, penSample, pointerPoints, sketchTouchAction, tipDown, jumpBreaks, attachPenDebug, type PenState } from './map/boxPen';

function showPrediction(map: MapLibreMap, strokes: CapturedStroke[], ink: ScreenPx[][]): void {
  const mass = strokes.length ? interpretSketch(strokes) : null;
  showUpright(map, ink[ink.length - 1] ?? [], mass?.heightM ?? null, ink.slice(0, -1));
  if (!mass?.heightM) return setMassData(map, null, 0, 0);
  const { storeys, floorHeightM } = boxStoreys(mass.heightM, DEFAULT_FLOOR_HEIGHT_M);
  setMassData(map, [mass.ring], storeys, floorHeightM, false, mass.holes);
}

const MIN_STROKE_STEP_PX = 2;
const PEN_ENDS = ['pointerup', 'pointercancel', 'mouseup'] as const;

const drawsByDrag = (s: SketchState) => (s.kind === 'idle' || s.kind === 'drawing') && (s.mode === 'freehand' || s.mode === 'box');

function syncDragPan(map: MapLibreMap, s: SketchState): void {
  const boxFlat = s.kind === 'idle' && s.mode === 'box' && !isTilted(map.getPitch());
  if ((drawsByDrag(s) && !boxFlat) || (s.kind === 'closed' && s.pull)) map.dragPan.disable();
  else map.dragPan.enable();
}

export const isSketching = (s: SketchState) => s.kind === 'idle' || s.kind === 'drawing';
export const locksParcelSelection = (s: SketchState) => s.kind === 'idle' || s.kind === 'drawing' || s.kind === 'closed';

export function useSketch(
  mapRef: RefObject<MapLibreMap | null>,
  mapReady: boolean,
  lockRef: RefObject<boolean>,
  pfi: string | null,
  geometry: PolygonGeometry | null,
  neighbours: PolygonGeometry[],
) {
  const [state, dispatch] = useReducer(sketchReducer, initialSketch);
  const [live, setCursor] = useState<OrthoSnap | null>(null);
  const cursor = live?.point ?? null;
  const stateRef = useRef(state);
  stateRef.current = state;
  const liveRef = useRef<OrthoSnap | null>(null);
  const pullRef = useRef<PullEdgeHandle | null>(null);
  const penRef = useRef<PenState>(emptyPen());
  const inkRef = useRef<ScreenPx[][]>([]);
  const geometryRef = useRef(geometry);
  geometryRef.current = geometry;
  lockRef.current = locksParcelSelection(state);

  useEffect(() => {
    dispatch(pfi ? { type: 'parcelSelected' } : { type: 'parcelCleared' });
    setCursor(null);
  }, [pfi]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    addDrawingLayers(map);

    let lastScreen: { x: number; y: number } | null = null;
    type PointerEvent = { lngLat: { lng: number; lat: number }; point: { x: number; y: number }; originalEvent?: { altKey?: boolean; button?: number } };
    const container = map.getCanvasContainer();
    const inSketch3d = (s: SketchState) => (s.kind === 'idle' || s.kind === 'drawing') && s.mode === 'box';
    let penId: number | null = null;
    const snapFor = (s: Extract<SketchState, { kind: 'drawing' }>, e: PointerEvent, closing: boolean): OrthoSnap =>
      orthoSnap(s.points[s.points.length - 1], [e.lngLat.lng, e.lngLat.lat], geometryRef.current, SNAP_ORTHO_TOLERANCE_DEG, closing || !!e.originalEvent?.altKey);
    const onClick = (e: PointerEvent) => {
      if (!isPrimaryButton(e.originalEvent)) return;
      const s = stateRef.current;
      if (!isSketching(s) || s.mode !== 'polyline') return;
      const closing = s.kind === 'drawing' && s.points.length >= 3 && nearFirstVertex(map, s.points[0], e.point);
      if (s.kind === 'drawing' && closing) {
        dispatch({ type: 'finish' });
        return;
      }
      dispatch({ type: 'addVertex', point: s.kind === 'drawing' ? snapFor(s, e, false).point : [e.lngLat.lng, e.lngLat.lat] });
    };
    const resetPen = () => {
      penRef.current = emptyPen();
      hideUpright(map);
      setMassData(map, null, 0, 0);
    };
    const onMouseDown = (e: PointerEvent) => {
      if (!isPrimaryButton(e.originalEvent)) return;
      const s = stateRef.current;
      if (s.kind !== 'idle' || s.mode !== 'freehand') return;
      lastScreen = e.point;
      dispatch({ type: 'strokeStart', point: [e.lngLat.lng, e.lngLat.lat] });
    };
    const onMouseMove = (e: PointerEvent) => {
      const s = stateRef.current;
      if (s.kind !== 'drawing') return;
      if (s.mode === 'polyline') {
        setCursor(snapFor(s, e, s.points.length >= 3 && nearFirstVertex(map, s.points[0], e.point)));
        return;
      }
      if (s.mode !== 'freehand') return;
      if (lastScreen && Math.hypot(e.point.x - lastScreen.x, e.point.y - lastScreen.y) < MIN_STROKE_STEP_PX) return;
      lastScreen = e.point;
      dispatch({ type: 'strokeMove', point: [e.lngLat.lng, e.lngLat.lat] });
    };
    const onMouseUp = (e: MouseEvent) => {
      if (!isPrimaryButton(e)) return;
      const s = stateRef.current;
      if (s.kind === 'drawing' && s.mode === 'freehand') dispatch({ type: 'strokeEnd' });
    };
    const onPenDown = (e: globalThis.PointerEvent) => {
      if (e.button !== 0 || !inSketch3d(stateRef.current) || !isTilted(map.getPitch())) return;
      if (penId !== null) endStroke(true);
      e.preventDefault();
      container.setPointerCapture?.(e.pointerId);
      penId = e.pointerId;
      const [p] = pointerPoints({ clientX: e.clientX, clientY: e.clientY }, container.getBoundingClientRect());
      lastScreen = p;
      penRef.current = { ground: [penSample(map, p)], upright: [], phase: 'ground' };
    };
    const onPenMove = (e: globalThis.PointerEvent) => {
      const s = stateRef.current;
      const pen = penRef.current;
      if (e.pointerId !== penId || !inSketch3d(s) || pen.phase !== 'ground') return;
      if (!tipDown(e)) return endStroke(true);
      for (const p of pointerPoints(e, container.getBoundingClientRect())) {
        if (jumpBreaks(lastScreen, p)) return endStroke(true);
        if (lastScreen && Math.hypot(p.x - lastScreen.x, p.y - lastScreen.y) < MIN_STROKE_STEP_PX) continue;
        lastScreen = p;
        pen.ground.push(penSample(map, p));
      }
      const view = boxView(map);
      const live = view ? captureStroke(pen.ground, view) : null;
      const done = s.kind === 'drawing' ? (s.strokes ?? []) : [];
      showPrediction(map, live ? [...done, live] : done, [...inkRef.current, pen.ground.map((q) => q.screen)]);
    };
    const onPenUp = (e: Event) => {
      if (penId !== null) endStroke(e.type !== 'pointercancel');
    };
    const endStroke = (keep: boolean) => {
      const id = penId;
      penId = null;
      if (id !== null && container.hasPointerCapture?.(id)) container.releasePointerCapture(id);
      const s = stateRef.current;
      const pen = penRef.current;
      penRef.current = emptyPen();
      if (!inSketch3d(s) || pen.phase !== 'ground') return;
      const view = boxView(map);
      const stroke = keep && view ? captureStroke(pen.ground, view) : null;
      if (!stroke) {
        showPrediction(map, s.kind === 'drawing' ? (s.strokes ?? []) : [], inkRef.current);
        return;
      }
      inkRef.current = [...inkRef.current, pen.ground.map((p) => p.screen)];
      dispatch({ type: 'sketchStroke', stroke });
    };
    const onKey = (e: KeyboardEvent) => {
      const k = stateRef.current;
      if (k.kind === 'drawing' && k.mode === 'box' && !isTextEntry(e.target as HTMLElement | null)) {
        if (e.key === 'Enter') dispatch({ type: 'sketchBuild' });
        if (e.key === 'Backspace') {
          e.preventDefault();
          inkRef.current = inkRef.current.slice(0, -1);
          dispatch({ type: 'sketchUndoStroke' });
        }
      }
      if (e.key === 'Escape') {
        resetPen();
        dispatch({ type: 'cancel' });
      }
      if (e.key === 'Backspace' && backspaceUndoes(stateRef.current, e.target as HTMLElement | null)) {
        e.preventDefault();
        dispatch({ type: 'undoVertex' });
      }
    };

    const pull = attachPullEdge({ map: map as unknown as PullMap, getState: () => stateRef.current, getParcel: () => geometryRef.current, getHidden: () => hiddenFor(map, stateRef.current), dispatch });
    pullRef.current = pull;
    const detachMassView = attachMassView(map);

    container.addEventListener('pointerdown', onPenDown);
    container.addEventListener('pointermove', onPenMove);
    for (const t of PEN_ENDS) window.addEventListener(t, onPenUp, true);
    container.addEventListener('lostpointercapture', onPenUp);
    const detachPenDebug = new URLSearchParams(window.location.search).has('pendebug') ? attachPenDebug(document, window) : null;
    map.on('click', onClick);
    map.on('mousedown', onMouseDown);
    map.on('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('keydown', onKey);
    return () => {
      pull.detach();
      detachMassView();
      pullRef.current = null;
      container.removeEventListener('pointerdown', onPenDown);
      container.removeEventListener('pointermove', onPenMove);
      for (const t of PEN_ENDS) window.removeEventListener(t, onPenUp, true);
      container.removeEventListener('lostpointercapture', onPenUp);
      detachPenDebug?.();
      map.off('click', onClick);
      map.off('mousedown', onMouseDown);
      map.off('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('keydown', onKey);
    };
  }, [mapRef, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const sketching = isSketching(state);
    syncDragPan(map, state);
    const touchAction = sketchTouchAction(drawsByDrag(state));
    map.getCanvasContainer().style.touchAction = touchAction;
    map.getCanvas().style.touchAction = touchAction;
    if (state.kind === 'drawing' && state.mode === 'box') {
      showPrediction(map, state.strokes ?? [], inkRef.current);
    } else {
      penRef.current = emptyPen();
      inkRef.current = [];
      hideUpright(map);
    }
    if (sketching) map.doubleClickZoom.disable();
    else map.doubleClickZoom.enable();
    map.getCanvas().style.cursor = sketching ? 'crosshair' : '';
    pullRef.current?.sync();
    if (state.kind !== 'drawing' || state.mode !== 'polyline') setCursor(null);
    liveRef.current = state.kind === 'drawing' && state.mode === 'polyline' ? live : null;
    setSketchData(map, state, liveRef.current?.point ?? null, liveRef.current, geometryRef.current);
  }, [mapRef, mapReady, state, live, geometry]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const relabel = () => {
      setSketchData(map, stateRef.current, liveRef.current?.point ?? null, liveRef.current, geometryRef.current);
      pullRef.current?.sync();
    };
    const resync = () => syncDragPan(map, stateRef.current);
    const dropInk = () => {
      if (penRef.current.phase || !inkRef.current.length) return;
      inkRef.current = [];
      hideUpright(map);
    };
    map.on('move', relabel);
    map.on('pitch', resync);
    map.on('movestart', dropInk);
    return () => {
      map.off('move', relabel);
      map.off('pitch', resync);
      map.off('movestart', dropInk);
    };
  }, [mapRef, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    return () => {
      removeSnapPill(map);
      removeEdgeOverlay(map);
      hideUpright(map);
    };
  }, [mapRef, mapReady]);

  const frame: StreetEdge | null = useMemo(() => (geometry ? streetEdgeBearing(geometry, neighbours) : null), [geometry, neighbours]);

  const measure: Measure | null = useMemo(() => {
    if (!geometry) return null;
    const f = frame ?? AXIS_FRAME;
    if (state.kind === 'closed') return measureSketch(state.ring, true, geometry, f);
    if (state.kind !== 'drawing') return null;
    if (state.box) return measureSketch(state.box.footprint, true, geometry, f);
    const path = state.mode === 'polyline' && cursor ? [...state.points, cursor] : state.points;
    return measureSketch(path, false, geometry, f);
  }, [state, cursor, geometry, frame]);

  const footprint: Footprint | null = useMemo(
    () => (state.kind === 'closed' ? footprintOf(state.ring, geometry, state.suggestions.trim, state.holes) : null),
    [state, geometry],
  );

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (state.kind === 'closed' && state.confirmed && footprint?.kind === 'ok') {
      setMassData(map, footprint.rings, state.suggestions.storeys, state.suggestions.floorHeightM, !!state.box, footprint.holes);
    } else if (!(state.kind === 'drawing' && state.mode === 'box')) {
      setMassData(map, null, 0, 0);
    }
  }, [mapRef, mapReady, state, footprint]);

  return { state, dispatch, measure, footprint, frame };
}
