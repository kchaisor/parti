import { useEffect, useMemo, useState, type RefObject } from 'react';
import type { Map as MapLibreMap, MapSourceDataEvent } from 'maplibre-gl';
import type { PolygonGeometry } from './lib/geo';
import { heightTileOf } from './lib/heightTiles';
import { fetchSurveyed, type SurveyedBuildings } from './lib/net/heights';
import { MAX_RADIUS_M, USUAL_RADIUS_M, aroundLot, buildingKey, countHeights, separateBuildings, type HeightCount, type NearBuilding } from './lib/surroundings';
import { buildingSource } from './map/basemap';
import { addSurroundingsLayer, fadeSurroundings, setSurroundings } from './map/surroundings';
import { THEME_CHANGE_MS } from './theme';

const RADIUS_KEY = 'parti-surroundings-m';
/** Below this the basemap joins buildings together. */
const BUILDING_MIN_ZOOM = 14;
const SETTLE_MS = 120;

export interface Surroundings extends HeightCount {
  /** 0 when they are off. */
  radiusM: number;
  setRadiusM(radiusM: number): void;
  loading: boolean;
  /** True when the council surveys could not be read, so only OpenStreetMap's heights are shown. */
  surveysFailed: boolean;
}

/** `read` is null when they could not be read. */
type Surveyed = { lot: PolygonGeometry; read: SurveyedBuildings | null; failed: boolean };
const NONE: SurveyedBuildings = { tiles: new Set(), buildings: [] };

function savedRadius(): number {
  try {
    const text = localStorage.getItem(RADIUS_KEY);
    const radius = Number(text);
    return text !== null && radius >= 0 && radius <= MAX_RADIUS_M ? radius : USUAL_RADIUS_M;
  } catch {
    return USUAL_RADIUS_M;
  }
}

/**
 * The buildings standing around the lot. Where a council survey reaches they are the survey's, and elsewhere they are read
 * from basemap tiles the map has already loaded.
 */
export function useSurroundings(mapRef: RefObject<MapLibreMap | null>, mapReady: boolean, lot: PolygonGeometry | null): Surroundings {
  const [radiusM, setRadius] = useState(savedRadius);
  const [surveyed, setSurveyed] = useState<Surveyed | null>(null);
  const survey = surveyed && surveyed.lot === lot ? surveyed : null;
  const [found, setFound] = useState<{ lot: PolygonGeometry; buildings: NearBuilding[] } | null>(null);
  const buildings = found && found.lot === lot ? found.buildings : null;
  const within = useMemo(() => (buildings ?? []).filter((b) => radiusM > 0 && b.properties.away <= radiusM), [buildings, radiusM]);

  const count = useMemo(() => countHeights(within), [within]);

  useEffect(() => {
    const map = mapRef.current;
    if (map && mapReady) addSurroundingsLayer(map);
  }, [mapRef, mapReady]);

  useEffect(() => {
    if (!lot) return;
    const abort = new AbortController();
    fetchSurveyed(lot, abort.signal)
      .then((read) => setSurveyed({ lot, read, failed: false }))
      .catch((error: unknown) => {
        if (abort.signal.aborted) return;
        console.error(error);
        setSurveyed({ lot, read: null, failed: true });
      });
    return () => abort.abort();
  }, [lot]);

  useEffect(() => {
    const map = mapRef.current;
    const source = map && mapReady ? buildingSource(map) : null;
    if (!map || !source || !lot || !survey) return;
    const { tiles, buildings: measured } = survey.read ?? NONE;
    const place = aroundLot(lot);
    const seen = new Map<string, NearBuilding | null>(measured.map((b, i) => [`survey ${i}`, place(b)]));
    let first = true;
    let timer: number | undefined;
    const read = () => {
      if (map.getZoom() < BUILDING_MIN_ZOOM || !map.isSourceLoaded(source)) return;
      const before = seen.size;
      for (const f of map.querySourceFeatures(source, { sourceLayer: 'building', filter: ['!', ['has', 'hide_3d']] })) {
        if (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon') continue;
        for (const building of separateBuildings({ geometry: f.geometry, properties: f.properties })) {
          const key = buildingKey(building);
          if (!seen.has(key)) seen.set(key, tiles.has(heightTileOf(building.geometry)) ? null : place(building));
        }
      }
      if (seen.size !== before || first) setFound({ lot, buildings: [...seen.values()].filter((b) => b !== null) });
      first = false;
    };
    const soon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, SETTLE_MS);
    };
    const onData = (e: MapSourceDataEvent) => {
      if (e.sourceId === source) soon();
    };
    map.on('sourcedata', onData);
    map.on('moveend', soon);
    soon();
    return () => {
      window.clearTimeout(timer);
      map.off('sourcedata', onData);
      map.off('moveend', soon);
    };
  }, [mapRef, mapReady, lot, survey]);

  useEffect(() => {
    const map = mapRef.current;
    if (map && mapReady && lot) setSurroundings(map, within);
  }, [mapRef, mapReady, lot, within]);

  const open = lot !== null;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    fadeSurroundings(map, open);
    if (open) return;
    const timer = window.setTimeout(() => setSurroundings(map, []), THEME_CHANGE_MS);
    return () => window.clearTimeout(timer);
  }, [mapRef, mapReady, open]);

  const setRadiusM = (next: number) => {
    setRadius(next);
    try {
      localStorage.setItem(RADIUS_KEY, String(next));
    } catch {
      // It still works for this visit.
    }
  };
  return {
    radiusM,
    setRadiusM,
    loading: buildings === null,
    ...count,
    surveysFailed: survey?.failed ?? false,
  };
}
