import { useEffect, useMemo, useRef, useState } from 'react';
import { BuildingToolbar } from './BuildingToolbar';
import { EntranceMarkers } from './EntranceMarkers';
import { LayoutGrips } from './LayoutGrips';
import { SketchPanel } from './SketchPanel';
import { useSketch } from './useSketch';
import { BuildingsView } from './BuildingsView';
import { ParkingSpaceView } from './ParkingSpaceView';
import { lotBuildings } from './lotBuildings';
import { useParkingCategory } from './useParkingCategory';
import { useMisses, useStandards } from './useStandards';
import { SiteView } from './SiteView';
import { GroundView } from './GroundView';
import { LandscapeView } from './LandscapeView';
import { useGrounds } from './useGrounds';
import { useGround } from './useGround';
import { setSiteData } from './map/siteLayers';
import { parcelEdges, type ParcelEdge } from './lib/sketch/streetEdge';
import { itemsOf } from './lib/site';
import { treesOn } from './lib/sketch/siteFacts';
import { CodesNote } from './CodesNote';
import { notesCollapsed } from './lib/sketch/panelCopy';
import { AddressSearch } from './AddressSearch';
import { CompareView } from './CompareView';
import { OptionsView } from './OptionsView';
import { SavedLotsView } from './SavedLotsView';
import { useSavedDesigns } from './useSavedDesigns';
import { SunCard } from './SunCard';
import { useSun } from './useSun';
import { SurroundingsCard } from './SurroundingsCard';
import { useSurroundings } from './useSurroundings';
import { useParcelMap } from './useParcelMap';
import { NAV_HINT_LABEL, NAV_HINT_TITLE } from './map/rhinoNav';
import type { AddressHit } from './lib/net/address';

const NO_EDGES: ParcelEdge[] = [];

export function App() {
  const container = useRef<HTMLDivElement>(null);
  const selectionLocked = useRef(false);
  const { mapRef, mapReady, tileStatus, selection, mapError, clearSelection, retryLookup, retrySite, lotsNear, openLot } = useParcelMap(container, selectionLocked);
  const geometry = selection?.geometry ?? null;
  const neighbours = selection?.neighbours;
  const site = selection?.site.state === 'done' ? selection.site.data : null;
  const edges = useMemo(() => (geometry && neighbours ? parcelEdges(geometry, neighbours, site) : NO_EDGES), [geometry, neighbours, site]);
  const [siteShown, setSiteShown] = useState(true);
  useEffect(() => {
    if (mapRef.current && mapReady) setSiteData(mapRef.current, geometry, siteShown ? site : null);
  }, [mapRef, mapReady, geometry, site, siteShown]);
  const zones = selection?.lookup.state === 'done' ? selection.lookup.codes.zones : null;
  const overlays = selection?.lookup.state === 'done' ? selection.lookup.codes.overlays : null;
  const [parkingCategory, setParkingCategory] = useParkingCategory(selection?.pfi ?? null);
  // Ahead of the sketch, so the ground is in place before anything is stood on it.
  const { ground, state: groundState, retry: retryGround } = useGround(mapRef, mapReady, geometry, siteShown);
  const sketch = useSketch(mapRef, mapReady, selectionLocked, selection?.pfi ?? null, geometry, edges, zones, ground, groundState.state === 'loading');
  const surroundings = useSurroundings(mapRef, mapReady, geometry);
  const [searched, setSearched] = useState<AddressHit | null>(null);
  const designs = useSavedDesigns(mapReady, selection, openLot, sketch.state, sketch.settled, sketch.dispatch, searched);
  const [comparing, setComparing] = useState(false);
  const sun = useSun(mapRef, mapReady, sketch.state, sketch.tiers, sketch.apartments?.heads, sketch.others, geometry, lotsNear, tileStatus, ground);
  const standards = useStandards(sketch.state, sketch.measure, sketch.footprint, sketch.tiers, sketch.apartments?.heads, sketch.others, zones, geometry, edges, ground);
  const doors = useMemo(() => sketch.apartments?.entrances.map((e) => e.door) ?? [], [sketch.apartments?.entrances]);
  const mappedTrees = useMemo(() => (geometry && site ? treesOn(geometry, itemsOf(site.trees)) : []), [geometry, site]);
  const grounds = useGrounds(mapRef, mapReady, sketch.state, geometry, site, mappedTrees, siteShown, edges, doors, ground, standards?.result ?? null);
  const current = useMemo(
    () => (sketch.state.kind === 'closed' ? { ring: sketch.state.ring, footprintM2: sketch.footprint?.kind === 'ok' ? sketch.footprint.areaM2 : 0 } : null),
    [sketch.state, sketch.footprint],
  );
  const misses = useMisses(sketch.others, current, zones, geometry, edges, ground);
  const outlines = useMemo(() => [...(current ? [current.ring] : []), ...sketch.others.map((o) => o.building.ring)], [current, sketch.others]);
  const onLot = useMemo(() => lotBuildings(sketch.state, sketch.tiers, sketch.footprint, sketch.apartments, sketch.others), [sketch.state, sketch.tiers, sketch.footprint, sketch.apartments, sketch.others]);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [scrollMore, setScrollMore] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) {
      setScrollMore(false);
      return;
    }
    const update = () => setScrollMore(el.scrollHeight - el.scrollTop - el.clientHeight > 1);
    update();
    el.addEventListener('scroll', update);
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      ro.disconnect();
    };
  }, [selection, sketch.state, sketch.measure, sketch.footprint, sketch.apartments, standards, notesOpen, designs.options, designs.notice]);

  return (
    <div className="app" data-theme={selection ? 'light' : 'dark'}>
      <div ref={container} className="map" />
      <header className="topbar">
        <h1>Parti</h1>
        <AddressSearch mapRef={mapRef} onPick={setSearched} />
      </header>

      <div className="status" role="status">
        {tileStatus.state === 'zoom' && 'Zoom in to street level to see Vicmap Property parcels.'}
        {tileStatus.state === 'loading' && 'Loading Vicmap Property parcels…'}
        {tileStatus.state === 'ready' && `${tileStatus.count} parcels loaded. Tap or click one to select it.`}
        {tileStatus.state === 'failed' && <span className="error">Parcels: {tileStatus.message}</span>}
        {mapError && <span className="error"> {mapError}</span>}
      </div>

      {mapReady && !selection && <SavedLotsView designs={designs} />}
      {selection && (
        <aside className="panel" aria-label="Selected parcel">
          <div className="panel-head">
            <h2>
              Selected parcel <span className="muted">· PFI {selection.pfi}</span>
            </h2>
          </div>
          <div className="panel-body" ref={bodyRef}>
            {selection.lookup.state === 'loading' && <p>Looking up Vicmap Planning…</p>}
            {selection.lookup.state === 'failed' && (
              <>
                <p className="error" role="alert">
                  Planning lookup failed: {selection.lookup.message}. No zone or overlay is shown.
                </p>
                <button type="button" onClick={retryLookup}>
                  Retry
                </button>
              </>
            )}
            {selection.lookup.state === 'done' && (
              <dl>
                <dt>Zone</dt>
                <dd data-testid="zones">
                  {selection.lookup.codes.zones.length ? selection.lookup.codes.zones.join(', ') : 'None returned'}
                </dd>
                <dt>Overlays</dt>
                <dd data-testid="overlays">
                  {selection.lookup.codes.overlays.length ? selection.lookup.codes.overlays.join(', ') : 'None returned'}
                </dd>
              </dl>
            )}
            {selection.gone && <p className="error">Vicmap Property no longer has this lot, so its saved shape is shown.</p>}
            <OptionsView designs={designs} geometry={selection.geometry} onCompare={() => setComparing(true)} />
            <SiteView
              site={selection.site}
              parcel={selection.geometry}
              edges={edges}
              zones={zones}
              buildings={outlines}
              notesOpen={!notesCollapsed(sketch.state, notesOpen)}
              shown={siteShown}
              onShown={setSiteShown}
              onRetry={retrySite}
            />
            <GroundView state={groundState} parcel={selection.geometry} building={sketch.state.kind === 'closed' ? sketch.state : null} dispatch={sketch.dispatch} onRetry={retryGround} />
            {!notesCollapsed(sketch.state, notesOpen) && <CodesNote />}
            <SketchPanel
              state={sketch.state}
              dispatch={sketch.dispatch}
              measure={sketch.measure}
              footprint={sketch.footprint}
              blocks={sketch.blocks}
              tiers={sketch.tiers}
              streetDeg={sketch.streetDeg}
              apartments={sketch.apartments}
              standards={standards}
              site={<BuildingsView state={sketch.state} blocks={sketch.blocks} tiers={sketch.tiers} footprint={sketch.footprint} others={sketch.others} apartments={sketch.apartments} misses={misses} parcel={selection.geometry} dispatch={sketch.dispatch} />}
              needs={onLot && <ParkingSpaceView buildings={onLot} parcel={selection.geometry} zones={zones} overlays={overlays} category={parkingCategory} onCategory={setParkingCategory} />}
              frame={sketch.frame}
              notesOpen={notesOpen}
              onToggleNotes={() => setNotesOpen((open) => !open)}
              penOnly={sketch.penOnly}
              onPenOnly={sketch.setPenOnly}
            />
            {sketch.state.kind === 'closed' && grounds && <LandscapeView state={sketch.state} report={grounds} notesOpen={notesOpen} dispatch={sketch.dispatch} />}
          </div>
          <div className={scrollMore ? 'panel-actions scroll-more' : 'panel-actions'} data-testid="panel-actions" data-scroll-more={scrollMore ? 'true' : 'false'}>
            <div className="pair">
              {sketch.state.kind === 'closed' && (
                <button type="button" className="redraw" onClick={() => sketch.dispatch({ type: 'redraw' })}>
                  Redraw
                </button>
              )}
              <button type="button" onClick={clearSelection}>
                Close and return to plan
              </button>
            </div>
          </div>
        </aside>
      )}

      {selection && comparing && (
        <CompareView
          designs={designs}
          site={{ geometry: selection.geometry, edges, zones, streetDeg: sketch.streetDeg, ground, trees: mappedTrees, parkingCategory }}
          onClose={() => setComparing(false)}
        />
      )}
      {selection && (
        <div className="cards">
          <SurroundingsCard surroundings={surroundings} incomplete={mapError !== null} />
          {sun && <SunCard sun={sun} shaped={ground !== null} />}
        </div>
      )}
      {selection && <EntranceMarkers mapRef={mapRef} state={sketch.state} apartments={sketch.apartments} dispatch={sketch.dispatch} />}
      {selection && <LayoutGrips mapRef={mapRef} state={sketch.state} apartments={sketch.apartments} dispatch={sketch.dispatch} />}
      {selection && <BuildingToolbar mapRef={mapRef} state={sketch.state} blocks={sketch.blocks} parcel={selection.geometry} apartments={sketch.apartments} ground={ground} canArrange={!!sketch.apartments?.shown && sketch.apartments.plan.kind === 'ok'} canUndo={sketch.canUndo} canRedo={sketch.canRedo} dispatch={sketch.dispatch} />}

      <footer className="credit">
        Contains Vicmap Property, Address, Planning, Transport, Vegetation and Elevation data © State of Victoria, licensed CC BY 4.0. Basemap ©
        OpenStreetMap contributors via OpenFreeMap. Inner-city building heights © City of Melbourne, licensed CC BY 4.0, with other outlines there from
        Overture Maps (OpenStreetMap contributors and Microsoft, ODbL). Parcel accuracy is indicative only.{' '}
        <span className="nav-hint" data-testid="nav-hint" title={NAV_HINT_TITLE}>
          {NAV_HINT_LABEL}
        </span>
      </footer>
    </div>
  );
}
