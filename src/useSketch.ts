import { useEffect, useMemo, useReducer, useRef, useState, type RefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { PolygonGeometry, Position } from './lib/geo';
import { footprintOf, type Footprint } from './lib/sketch/clip';
import { totalHeightM } from './lib/sketch/mass';
import { backspaceUndoes } from './lib/sketch/keys';
import { AXIS_FRAME, measureSketch, type Measure } from './lib/sketch/measure';
import { streetEdgeBearing, type StreetEdge } from './lib/sketch/streetEdge';
import { initialSketch, sketchReducer, type SketchState } from './lib/sketch/state';
import { addMassLayers, setMassData } from './map/mass';
import { addSketchLayers, nearFirstVertex, setSketchData } from './map/sketch';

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
  const [cursor, setCursor] = useState<Position | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const liveCursorRef = useRef<Position | null>(null);
  lockRef.current = locksParcelSelection(state);

  useEffect(() => {
    dispatch(pfi ? { type: 'parcelSelected' } : { type: 'parcelCleared' });
    setCursor(null);
  }, [pfi]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    addSketchLayers(map);
    addMassLayers(map);

    let lastScreen: { x: number; y: number } | null = null;
    const onClick = (e: { lngLat: { lng: number; lat: number }; point: { x: number; y: number } }) => {
      const s = stateRef.current;
      if (!isSketching(s) || s.mode !== 'polyline') return;
      if (s.kind === 'drawing' && s.points.length >= 3 && nearFirstVertex(map, s.points[0], e.point)) {
        dispatch({ type: 'finish' });
        return;
      }
      dispatch({ type: 'addVertex', point: [e.lngLat.lng, e.lngLat.lat] });
    };
    const onMouseDown = (e: { lngLat: { lng: number; lat: number }; point: { x: number; y: number } }) => {
      const s = stateRef.current;
      if (s.kind !== 'idle' || s.mode !== 'freehand') return;
      lastScreen = e.point;
      dispatch({ type: 'strokeStart', point: [e.lngLat.lng, e.lngLat.lat] });
    };
    const onMouseMove = (e: { lngLat: { lng: number; lat: number }; point: { x: number; y: number } }) => {
      const s = stateRef.current;
      if (s.kind !== 'drawing') return;
      if (s.mode === 'polyline') {
        setCursor([e.lngLat.lng, e.lngLat.lat]);
        return;
      }
      if (lastScreen && Math.hypot(e.point.x - lastScreen.x, e.point.y - lastScreen.y) < MIN_STROKE_STEP_PX) return;
      lastScreen = e.point;
      dispatch({ type: 'strokeMove', point: [e.lngLat.lng, e.lngLat.lat] });
    };
    const onMouseUp = () => dispatch({ type: 'strokeEnd' });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dispatch({ type: 'cancel' });
      if (e.key === 'Backspace' && backspaceUndoes(stateRef.current, e.target as HTMLElement | null)) {
        e.preventDefault();
        dispatch({ type: 'undoVertex' });
      }
    };

    map.on('click', onClick);
    map.on('mousedown', onMouseDown);
    map.on('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('keydown', onKey);
    return () => {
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
    if (freehand) map.dragPan.disable();
    else map.dragPan.enable();
    if (sketching) map.doubleClickZoom.disable();
    else map.doubleClickZoom.enable();
    map.getCanvas().style.cursor = sketching ? 'crosshair' : '';
    if (state.kind !== 'drawing' || state.mode !== 'polyline') setCursor(null);
    liveCursorRef.current = state.kind === 'drawing' && state.mode === 'polyline' ? cursor : null;
    setSketchData(map, state, liveCursorRef.current);
  }, [mapRef, mapReady, state, cursor]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const relabel = () => setSketchData(map, stateRef.current, liveCursorRef.current);
    const events = ['zoomend', 'pitchend', 'rotateend'] as const;
    for (const ev of events) map.on(ev, relabel);
    return () => {
      for (const ev of events) map.off(ev, relabel);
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
      setMassData(map, footprint.rings, totalHeightM(state.suggestions.storeys, state.suggestions.floorHeightM));
    } else {
      setMassData(map, null, 0);
    }
  }, [mapRef, mapReady, state, footprint]);

  return { state, dispatch, measure, footprint, frame };
}
