import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Map as MapLibreMap, NavigationControl, type GeoJSONSource } from 'maplibre-gl';
import { geometryBounds, type Bounds, type PolygonGeometry } from './lib/geo';
import { ParcelStore, type LotsNear } from './lib/parcelStore';
import { fetchParcelTile } from './lib/net/parcels';
import { lookupPlanning, type PlanningCodes } from './lib/net/planning';
import { lookupSite } from './lib/net/site';
import type { SiteLookup } from './lib/site';
import { MAX_TILES_PER_VIEW, PARCEL_MIN_ZOOM, tilesForBounds } from './lib/tiles';
import { PARCEL_FILL, PARCEL_SOURCE, addParcelLayers } from './map/layers';
import { addSiteLayers } from './map/siteLayers';
import { attachParcelHover } from './map/hover';
import { attachRhinoNav } from './map/rhinoNav';
import { withoutExtrusions, withoutPoi } from './map/basemap';

const BASEMAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const MELBOURNE: [number, number] = [144.9786, -37.7977];
const SELECT_PITCH = 60;
const NEIGHBOUR_MARGIN_DEG = 0.0001;

export type Lookup =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'done'; codes: PlanningCodes }
  | { state: 'failed'; message: string };

export type TileStatus =
  | { state: 'zoom' }
  | { state: 'loading' }
  | { state: 'ready'; count: number }
  | { state: 'failed'; message: string };

export interface Selection {
  pfi: string;
  geometry: PolygonGeometry;
  neighbours: PolygonGeometry[];
  lookup: Lookup;
  site: SiteLookup;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function useParcelMap(container: RefObject<HTMLDivElement | null>, selectionLocked: RefObject<boolean>) {
  const mapRef = useRef<MapLibreMap | null>(null);
  const [tileStatus, setTileStatus] = useState<TileStatus>({ state: 'zoom' });
  const [selection, setSelection] = useState<Selection | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const clearRef = useRef<() => void>(() => {});
  const retryRef = useRef<() => void>(() => {});
  const retrySiteRef = useRef<() => void>(() => {});
  const storeRef = useRef<ParcelStore | null>(null);
  const lotsNear = useCallback((bounds: Bounds): LotsNear => storeRef.current?.near(bounds) ?? { lots: [], complete: false }, []);

  useEffect(() => {
    if (!container.current) return;
    const map = new MapLibreMap({
      container: container.current,
      style: BASEMAP_STYLE,
      center: MELBOURNE,
      zoom: 15,
      pitch: 0,
      maxPitch: 70,
      attributionControl: {
        compact: true,
        customAttribution: 'Contains Vicmap data © State of Victoria (CC BY 4.0)',
      },
    });
    mapRef.current = map;
    const detachNav = attachRhinoNav(map);
    let detachHover: (() => void) | null = null;
    map.addControl(new NavigationControl({ visualizePitch: true }), 'bottom-right');

    const store = new ParcelStore(fetchParcelTile);
    storeRef.current = store;
    let tileAbort = new AbortController();
    let lookupAbort = new AbortController();
    let siteAbort = new AbortController();
    let selectedPfi: string | null = null;
    let selectedGeometry: PolygonGeometry | null = null;
    let selectedNeighbours: PolygonGeometry[] = [];
    let lastClick: { lng: number; lat: number } | null = null;
    let moveTimer: number | undefined;

    let drawnCount = 0;
    const drawParcels = () => {
      const source = map.getSource(PARCEL_SOURCE) as GeoJSONSource | undefined;
      const parcels = store.collection();
      source?.setData(parcels);
      drawnCount = parcels.features.length;
      if (selectedPfi) {
        map.setFeatureState({ source: PARCEL_SOURCE, id: selectedPfi }, { selected: true });
        const pfi = selectedPfi;
        const neighbours = store.neighbours(pfi, NEIGHBOUR_MARGIN_DEG);
        if (neighbours.length !== selectedNeighbours.length) {
          selectedNeighbours = neighbours;
          setSelection((cur) => (cur && cur.pfi === pfi ? { ...cur, neighbours } : cur));
        }
      }
    };

    const syncTiles = async () => {
      if (map.getZoom() < PARCEL_MIN_ZOOM) {
        setTileStatus({ state: 'zoom' });
        return;
      }
      const b = map.getBounds();
      const tiles = tilesForBounds([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
      if (tiles.length > MAX_TILES_PER_VIEW) {
        setTileStatus({ state: 'zoom' });
        return;
      }
      tileAbort.abort();
      tileAbort = new AbortController();
      const signal = tileAbort.signal;
      if (tiles.every((t) => store.has(t))) {
        const count = store.collection().features.length;
        // A request overtaken by the next move still stores its parcels, but has not drawn them.
        if (count !== drawnCount) drawParcels();
        setTileStatus({ state: 'ready', count });
        return;
      }
      setTileStatus({ state: 'loading' });
      const result = await store.ensure(tiles, signal);
      if (signal.aborted) return;
      drawParcels();
      if (result.failed.length) {
        setTileStatus({
          state: 'failed',
          message: `${result.failed.length} of ${tiles.length} parcel tiles failed: ${result.failed[0].error.message}`,
        });
      } else {
        setTileStatus({ state: 'ready', count: store.collection().features.length });
      }
    };

    const update = (pfi: string, change: Partial<Selection>) => setSelection((cur) => (cur && cur.pfi === pfi ? { ...cur, ...change } : cur));

    const runLookup = (pfi: string) => {
      if (!lastClick) return;
      lookupAbort.abort();
      lookupAbort = new AbortController();
      const signal = lookupAbort.signal;
      update(pfi, { lookup: { state: 'loading' } });
      lookupPlanning(lastClick.lng, lastClick.lat, signal).then(
        (codes) => {
          if (!signal.aborted) update(pfi, { lookup: { state: 'done', codes } });
        },
        (error: unknown) => {
          if (!signal.aborted) update(pfi, { lookup: { state: 'failed', message: message(error) } });
        },
      );
    };

    const runSite = (pfi: string) => {
      if (!selectedGeometry) return;
      siteAbort.abort();
      siteAbort = new AbortController();
      const signal = siteAbort.signal;
      update(pfi, { site: { state: 'loading' } });
      void lookupSite(geometryBounds(selectedGeometry), signal).then((data) => {
        if (!signal.aborted) update(pfi, { site: { state: 'done', data } });
      });
    };

    const deselect = () => {
      if (selectedPfi) map.setFeatureState({ source: PARCEL_SOURCE, id: selectedPfi }, { selected: false });
      selectedPfi = null;
      selectedGeometry = null;
      selectedNeighbours = [];
      lastClick = null;
      lookupAbort.abort();
      siteAbort.abort();
      setSelection(null);
    };

    map.on('load', () => {
      const kept = new Set(withoutPoi(withoutExtrusions(map.getStyle().layers)).map((l) => l.id));
      for (const layer of map.getStyle().layers) if (!kept.has(layer.id)) map.removeLayer(layer.id);
      addParcelLayers(map);
      addSiteLayers(map);
      detachHover = attachParcelHover(map, PARCEL_SOURCE, PARCEL_FILL);
      map.on('click', PARCEL_FILL, (e) => {
        if (selectionLocked.current) return;
        const pfi = e.features?.[0]?.id;
        if (pfi === undefined) return;
        const parcel = store.get(String(pfi));
        if (!parcel) return;
        deselect();
        selectedPfi = String(pfi);
        selectedGeometry = parcel.geometry;
        selectedNeighbours = store.neighbours(selectedPfi, NEIGHBOUR_MARGIN_DEG);
        lastClick = { lng: e.lngLat.lng, lat: e.lngLat.lat };
        map.setFeatureState({ source: PARCEL_SOURCE, id: selectedPfi }, { selected: true });
        const [w, s, ea, n] = geometryBounds(parcel.geometry);
        map.fitBounds(
          [
            [w, s],
            [ea, n],
          ],
          {
            pitch: SELECT_PITCH,
            padding: { top: 90, bottom: 90, left: 420, right: 90 },
            maxZoom: 20,
            duration: 2200,
            essential: true,
          },
        );
        setSelection({ pfi: selectedPfi, geometry: parcel.geometry, neighbours: selectedNeighbours, lookup: { state: 'loading' }, site: { state: 'loading' } });
        runLookup(selectedPfi);
        runSite(selectedPfi);
      });
      map.on('moveend', () => {
        window.clearTimeout(moveTimer);
        moveTimer = window.setTimeout(syncTiles, 250);
      });
      syncTiles();
      setMapReady(true);
    });

    map.on('error', (e) => {
      const url = (e as { source?: { url?: string } }).source?.url;
      if (url?.includes('openfreemap')) setMapError(`Basemap failed to load: ${message(e.error)}`);
    });

    clearRef.current = () => {
      deselect();
      map.easeTo({ pitch: 0, duration: 1200 });
    };
    retryRef.current = () => {
      if (selectedPfi) runLookup(selectedPfi);
    };
    retrySiteRef.current = () => {
      if (selectedPfi) runSite(selectedPfi);
    };

    return () => {
      window.clearTimeout(moveTimer);
      tileAbort.abort();
      lookupAbort.abort();
      siteAbort.abort();
      detachNav();
      detachHover?.();
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, [container, selectionLocked]);

  return {
    mapRef,
    mapReady,
    tileStatus,
    selection,
    mapError,
    clearSelection: () => clearRef.current(),
    retryLookup: () => retryRef.current(),
    retrySite: () => retrySiteRef.current(),
    lotsNear,
  };
}
