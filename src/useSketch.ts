import { useEffect, useMemo, useReducer, useRef, useState, type RefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { PolygonGeometry } from './lib/geo';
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

const MIN_STROKE_STEP_PX = 2;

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
      if (lastScreen && Math.hypot(e.point.x - lastScreen.x, e.point.y - lastScreen.y) < MIN_STROKE_STEP_PX) return;
      lastScreen = e.point;
      dispatch({ type: 'strokeMove', point: [e.lngLat.lng, e.lngLat.lat] });
    };
    const onMouseUp = (e: MouseEvent) => {
      if (isPrimaryButton(e)) dispatch({ type: 'strokeEnd' });
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dispatch({ type: 'cancel' });
      if (e.key === 'Backspace' && backspaceUndoes(stateRef.current, e.target as HTMLElement | null)) {
        e.preventDefault();
        dispatch({ type: 'undoVertex' });
      }
    };

    const pull = attachPullEdge({ map: map as unknown as PullMap, getState: () => stateRef.current, getParcel: () => geometryRef.current, dispatch });
    pullRef.current = pull;
    const detachMassView = attachMassView(map);

    map.on('click', onClick);
    map.on('mousedown', onMouseDown);
    map.on('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('keydown', onKey);
    return () => {
      pull.detach();
      detachMassView();
      pullRef.current = null;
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
    const freehand = sketching && state.mode === 'freehand';
    if (freehand || (state.kind === 'closed' && state.pull)) map.dragPan.disable();
    else map.dragPan.enable();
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
    const relabel = () => setSketchData(map, stateRef.current, liveRef.current?.point ?? null, liveRef.current, geometryRef.current);
    map.on('move', relabel);
    return () => {
      map.off('move', relabel);
    };
  }, [mapRef, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    return () => {
      removeSnapPill(map);
      removeEdgeOverlay(map);
    };
  }, [mapRef, mapReady]);

  const frame: StreetEdge | null = useMemo(() => (geometry ? streetEdgeBearing(geometry, neighbours) : null), [geometry, neighbours]);

  const measure: Measure | null = useMemo(() => {
    if (!geometry) return null;
    const f = frame ?? AXIS_FRAME;
    if (state.kind === 'closed') return measureSketch(state.ring, true, geometry, f);
    if (state.kind !== 'drawing') return null;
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
      setMassData(map, footprint.rings, state.suggestions.storeys, state.suggestions.floorHeightM);
    } else {
      setMassData(map, null, 0, 0);
    }
  }, [mapRef, mapReady, state, footprint]);

  return { state, dispatch, measure, footprint, frame };
}
