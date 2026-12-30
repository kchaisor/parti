import { useCallback, useEffect, useState, type RefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { PolygonGeometry } from './lib/geo';
import { groundFrom, type Ground } from './lib/ground';
import { fetchSurvey } from './lib/net/ground';
import { setGroundContours, showGround } from './map/groundLayer';
import { SITE_SOURCE } from './map/siteLayers';

export type GroundState = { state: 'loading' } | { state: 'shaped'; ground: Ground } | { state: 'none' } | { state: 'failed'; message: string };

const LOADING: GroundState = { state: 'loading' };

/** Resolves once the map has stopped, so working the ground out never makes the zoom to a lot stutter. */
const settled = (map: MapLibreMap) => new Promise<void>((done) => (map.isMoving() ? void map.once('moveend', () => done()) : done()));

/** The ground around the picked lot, from Vicmap's contours. The map is flat until it is ready, and stays flat where there are none. */
export function useGround(mapRef: RefObject<MapLibreMap | null>, mapReady: boolean, lot: PolygonGeometry | null, contoursShown: boolean): { ground: Ground | null; state: GroundState; retry: () => void } {
  const [found, setFound] = useState<{ lot: PolygonGeometry; state: GroundState } | null>(null);
  const [tries, setTries] = useState(0);
  const state = found && found.lot === lot ? found.state : LOADING;
  const ground = state.state === 'shaped' ? state.ground : null;

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !lot) return;
    const abort = new AbortController();
    const set = (next: GroundState) => !abort.signal.aborted && setFound({ lot, state: next });
    set(LOADING);
    fetchSurvey(lot, abort.signal)
      .then(async (survey) => {
        await settled(map);
        if (abort.signal.aborted) return;
        const made = groundFrom(survey);
        set(made ? { state: 'shaped', ground: made } : { state: 'none' });
      })
      .catch((error: unknown) => set({ state: 'failed', message: error instanceof Error ? error.message : String(error) }));
    return () => abort.abort();
  }, [mapRef, mapReady, lot, tries]);

  useEffect(() => {
    if (mapRef.current && mapReady) showGround(mapRef.current, ground);
  }, [mapRef, mapReady, ground]);

  useEffect(() => {
    if (mapRef.current && mapReady) setGroundContours(mapRef.current, contoursShown ? ground : null, `${SITE_SOURCE}-contour`);
  }, [mapRef, mapReady, ground, contoursShown]);

  return { ground, state, retry: useCallback(() => setTries((n) => n + 1), []) };
}
