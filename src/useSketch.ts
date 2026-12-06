import { useEffect, useMemo, useReducer, useRef, useState, type RefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { PolygonGeometry } from './lib/geo';
import { recogniseBox, liveBoxHeight, liveBoxMass, type PenStroke } from './lib/sketch/boxSketch';
import { footprintOf, type Footprint } from './lib/sketch/clip';
import { backspaceUndoes, isPrimaryButton } from './lib/sketch/keys';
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
import { boxView, emptyPen, isTilted, penForRetry, penSample, subPixel, type ClientPoint, type PenState } from './map/boxPen';

const MIN_STROKE_STEP_PX = 2;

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
  const retryGroundRef = useRef<PenStroke | null>(null);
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
    let lastPointer: ClientPoint | null = null;
    const onPointer = (e: globalThis.PointerEvent) => {
      lastPointer = { clientX: e.clientX, clientY: e.clientY };
    };
    type PointerEvent = { lngLat: { lng: number; lat: number }; point: { x: number; y: number }; originalEvent?: { altKey?: boolean; button?: number; clientX?: number; clientY?: number } };
    const penAt = (e: PointerEvent) => {
      const o = e.originalEvent;
      return penSample(map, subPixel(e.point, o && o.clientX !== undefined && o.clientY !== undefined ? { clientX: o.clientX, clientY: o.clientY } : undefined, lastPointer));
    };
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
      if (s.kind === 'drawing' && s.mode === 'box' && s.box) {
        lastScreen = e.point;
        penRef.current = { ...penRef.current, upright: [penAt(e)], phase: 'upright' };
        return;
      }
      if (s.kind !== 'idle' || (s.mode !== 'freehand' && s.mode !== 'box')) return;
      if (s.mode === 'box') {
        if (!isTilted(map.getPitch())) return;
        penRef.current = { ground: [penAt(e)], upright: [], phase: 'ground' };
      }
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
      const pen = penRef.current;
      if (s.mode === 'box' && pen.phase === null) return;
      if (lastScreen && Math.hypot(e.point.x - lastScreen.x, e.point.y - lastScreen.y) < MIN_STROKE_STEP_PX) return;
      lastScreen = e.point;
      if (s.mode === 'box' && pen.phase === 'upright') {
        pen.upright.push(penAt(e));
        const view = s.box ? boxView(map) : null;
        const heightM = view && s.box ? liveBoxHeight(s.box.footprint, pen.upright, view) : null;
        showUpright(map, pen.upright.map((p) => p.screen), heightM);
        const ghost = s.box ? liveBoxMass(s.box.footprint, heightM) : null;
        setMassData(map, ghost?.rings ?? null, ghost?.storeys ?? 0, ghost?.floorHeightM ?? 0);
        return;
      }
      if (s.mode === 'box') pen.ground.push(penAt(e));
      dispatch({ type: 'strokeMove', point: [e.lngLat.lng, e.lngLat.lat] });
    };
    const onMouseUp = (e: MouseEvent) => {
      if (!isPrimaryButton(e)) return;
      const s = stateRef.current;
      const pen = penRef.current;
      if (s.kind === 'drawing' && s.mode === 'box' && pen.phase === 'upright') {
        const upright = pen.upright;
        hideUpright(map);
        setMassData(map, null, 0, 0);
        penRef.current = { ...pen, upright: [], phase: null };
        if (upright.length < 2) return;
        const view = boxView(map);
        const recognition = view ? recogniseBox(pen.ground, upright, view) : { kind: 'notBox' as const, reason: 'no-camera' as const };
        retryGroundRef.current = pen.ground;
        dispatch({ type: 'boxRead', recognition, fallback: pen.ground.flatMap((p) => (p.ground ? [p.ground] : [])) });
        return;
      }
      if ((s.kind === 'drawing' || s.kind === 'idle') && s.mode === 'box' && pen.phase !== 'ground') return;
      penRef.current = { ...pen, phase: null };
      dispatch({ type: 'strokeEnd' });
    };
    const onKey = (e: KeyboardEvent) => {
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

    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('pointermove', onPointer, true);
    map.on('click', onClick);
    map.on('mousedown', onMouseDown);
    map.on('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('keydown', onKey);
    return () => {
      pull.detach();
      detachMassView();
      pullRef.current = null;
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('pointermove', onPointer, true);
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
    if (!(state.kind === 'drawing' && state.mode === 'box')) {
      penRef.current = emptyPen();
      hideUpright(map);
      setMassData(map, null, 0, 0);
    } else if (state.box && penRef.current.ground.length === 0 && retryGroundRef.current) {
      penRef.current = penForRetry(retryGroundRef.current);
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
    map.on('move', relabel);
    map.on('pitch', resync);
    return () => {
      map.off('move', relabel);
      map.off('pitch', resync);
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
    () => (state.kind === 'closed' ? footprintOf(state.ring, geometry, state.suggestions.trim) : null),
    [state, geometry],
  );

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (state.kind === 'closed' && state.confirmed && footprint?.kind === 'ok') {
      setMassData(map, footprint.rings, state.suggestions.storeys, state.suggestions.floorHeightM, !!state.box);
    } else {
      setMassData(map, null, 0, 0);
    }
  }, [mapRef, mapReady, state, footprint]);

  return { state, dispatch, measure, footprint, frame };
}
