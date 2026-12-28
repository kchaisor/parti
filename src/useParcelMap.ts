import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Map as MapLibreMap, NavigationControl, type GeoJSONSource } from 'maplibre-gl';
import { geometryBounds, type Bounds, type PolygonGeometry, type Position } from './lib/geo';
import { ParcelStore, type LotsNear } from './lib/parcelStore';
import { fetchParcelTile } from './lib/net/parcels';
import { lookupPlanning, type PlanningCodes } from './lib/net/planning';
import { lookupSite } from './lib/net/site';
import { localProjector } from './lib/sketch/projection';
import type { SiteLookup } from './lib/site';
import { MAX_TILES_PER_VIEW, PARCEL_MIN_ZOOM, tilesForBounds } from './lib/tiles';
import { PARCEL_FILL, PARCEL_SOURCE, addParcelLayers, setParcelTheme } from './map/layers';
import { addSiteLayers } from './map/siteLayers';
import { MASS_PLAN_LAYER } from './map/mass';
import { addSpreadLayer } from './map/themeSpread';
import { attachParcelHover } from './map/hover';
import { attachRhinoNav } from './map/rhinoNav';
import { setBasemapTheme, themedStyle } from './map/basemap';
import { THEME_CHANGE_MS, type MapTheme } from './theme';

const BASEMAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const MELBOURNE: [number, number] = [144.9786, -37.7977];
const SELECT_PITCH = 60;
/** How much ground to keep in view around a picked lot, so its neighbours show. */
const SELECT_MARGIN_M = 30;
/** These two match the phone rules in styles.css. */
export const PHONE_MAX_PX = 700;
export const PHONE_SHEET_SHARE = 0.44;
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
  /** Where the lot was clicked. */
  at: Position;
  /** True for a saved lot that Vicmap Property no longer has. */
  gone?: boolean;
  site: SiteLookup;
}

/** What it takes to select a lot, without waiting for its parcels to load. */
export type LotToOpen = Pick<Selection, 'pfi' | 'geometry' | 'at'>;

/** Keeps the lot clear of the cards: beside the panel, or between the cards on a phone. */
export const viewPadding = ({ clientWidth, clientHeight }: { clientWidth: number; clientHeight: number }) =>
  clientWidth <= PHONE_MAX_PX ? { top: 130, bottom: Math.round(clientHeight * PHONE_SHEET_SHARE) + 100, left: 20, right: 20 } : { top: 90, bottom: 90, left: 420, right: 90 };

const middleOf = (geometry: PolygonGeometry): Position => {
  const [w, s, e, n] = geometryBounds(geometry);
  return [(w + e) / 2, (s + n) / 2];
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function useParcelMap(container: RefObject<HTMLDivElement | null>, selectionLocked: RefObject<boolean>) {
  const mapRef = useRef<MapLibreMap | null>(null);
  const [tileStatus, setTileStatus] = useState<TileStatus>({ state: 'zoom' });
  const [selection, setSelection] = useState<Selection | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const clearRef = useRef<() => void>(() => {});
  const retryRef = useRef<() => void>(() => {});
  const openRef = useRef<(lot: LotToOpen, atOnce: boolean) => void>(() => {});
  const openLot = useCallback((lot: LotToOpen, atOnce = false) => openRef.current(lot, atOnce), []);
  const retrySiteRef = useRef<() => void>(() => {});
  const storeRef = useRef<ParcelStore | null>(null);
  const lotsNear = useCallback((bounds: Bounds): LotsNear => storeRef.current?.near(bounds) ?? { lots: [], complete: false }, []);

  useEffect(() => {
    if (!container.current) return;
    const map = new MapLibreMap({
      container: container.current,
      center: MELBOURNE,
      zoom: 15,
      pitch: 0,
      maxPitch: 70,
      attributionControl: {
        compact: true,
        customAttribution: 'Contains Vicmap data © State of Victoria (CC BY 4.0) | Building heights © City of Melbourne (CC BY 4.0)',
      },
    });
    map.setStyle(BASEMAP_STYLE, { transformStyle: (_, style) => themedStyle(style, 'dark') });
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
    let lastClick: Position | null = null;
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
        // A saved lot opens with the shape it was saved with. Once Vicmap has loaded, its shape wins.
        const loaded = store.get(pfi)?.geometry;
        if (loaded && loaded !== selectedGeometry) {
          const changed = JSON.stringify(loaded) !== JSON.stringify(selectedGeometry);
          selectedGeometry = loaded;
          if (changed) setSelection((cur) => (cur && cur.pfi === pfi ? { ...cur, geometry: loaded } : cur));
        }
        const gone = !loaded && !!selectedGeometry && store.near(geometryBounds(selectedGeometry)).complete;
        setSelection((cur) => (cur && cur.pfi === pfi && !!cur.gone !== gone ? { ...cur, gone } : cur));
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
      lookupPlanning(lastClick[0], lastClick[1], signal).then(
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

    let theme: MapTheme = 'dark';
    /** Spreads the new colours out from `from`, or changes them at once without it. People who ask for less motion get a fade. */
    const changeTheme = (next: MapTheme, from: PolygonGeometry | null) => {
      if (next === theme) return;
      const spread = addSpreadLayer(map, map.getLayer(MASS_PLAN_LAYER) ? MASS_PLAN_LAYER : undefined);
      let fadeMs = 0;
      if (!from) spread.stop();
      else if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !spread.capture(middleOf(from), theme)) fadeMs = THEME_CHANGE_MS;
      theme = next;
      setBasemapTheme(map, theme, fadeMs);
      setParcelTheme(map, theme, fadeMs);
    };

    const select = ({ pfi, geometry, at }: LotToOpen, atOnce = false) => {
      const lot = store.get(pfi)?.geometry ?? geometry;
      changeTheme('light', atOnce ? null : lot);
      deselect();
      selectedPfi = pfi;
      selectedGeometry = lot;
      selectedNeighbours = store.neighbours(pfi, NEIGHBOUR_MARGIN_DEG);
      lastClick = at;
      map.setFeatureState({ source: PARCEL_SOURCE, id: pfi }, { selected: true });
      const [w, s, e, n] = geometryBounds(selectedGeometry);
      map.fitBounds(
        [
          localProjector([w, s]).unproject([-SELECT_MARGIN_M, -SELECT_MARGIN_M]),
          localProjector([e, n]).unproject([SELECT_MARGIN_M, SELECT_MARGIN_M]),
        ],
        {
          pitch: SELECT_PITCH,
          padding: viewPadding(map.getContainer()),
          maxZoom: 20,
          duration: atOnce ? 0 : 2200,
          essential: true,
        },
      );
      setSelection({ pfi, geometry: selectedGeometry, neighbours: selectedNeighbours, at, lookup: { state: 'loading' }, site: { state: 'loading' } });
      runLookup(pfi);
      runSite(pfi);
    };
    openRef.current = select;

    map.on('load', () => {
      addParcelLayers(map);
      addSiteLayers(map);
      addSpreadLayer(map);
      detachHover = attachParcelHover(map, PARCEL_SOURCE, PARCEL_FILL);
      map.on('click', PARCEL_FILL, (e) => {
        if (selectionLocked.current) return;
        const pfi = e.features?.[0]?.id;
        if (pfi === undefined) return;
        const parcel = store.get(String(pfi));
        if (!parcel) return;
        select({ pfi: String(pfi), geometry: parcel.geometry, at: [e.lngLat.lng, e.lngLat.lat] });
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
      changeTheme('dark', selectedGeometry);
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
    openLot,
  };
}
