import { useEffect, useRef, useState } from 'react';
import { BuildingToolbar } from './BuildingToolbar';
import { EntranceMarkers } from './EntranceMarkers';
import { SketchPanel } from './SketchPanel';
import { useSketch } from './useSketch';
import { useStandards } from './useStandards';
import { CodesNote } from './CodesNote';
import { notesCollapsed } from './lib/sketch/panelCopy';
import { AddressSearch } from './AddressSearch';
import { CompareView } from './CompareView';
import { OptionsView } from './OptionsView';
import { SavedLotsView } from './SavedLotsView';
import { useSavedDesigns } from './useSavedDesigns';
import { SunCard } from './SunCard';
import { useSun } from './useSun';
import { useParcelMap } from './useParcelMap';
import { NAV_HINT_LABEL, NAV_HINT_TITLE } from './map/rhinoNav';
import type { PolygonGeometry } from './lib/geo';
import type { AddressHit } from './lib/net/address';

const NO_NEIGHBOURS: PolygonGeometry[] = [];

export function App() {
  const container = useRef<HTMLDivElement>(null);
  const selectionLocked = useRef(false);
  const { mapRef, mapReady, tileStatus, selection, mapError, clearSelection, retryLookup, lotsNear, openLot } = useParcelMap(container, selectionLocked);
  const sketch = useSketch(mapRef, mapReady, selectionLocked, selection?.pfi ?? null, selection?.geometry ?? null, selection?.neighbours ?? NO_NEIGHBOURS);
  const [searched, setSearched] = useState<AddressHit | null>(null);
  const designs = useSavedDesigns(mapReady, selection, openLot, sketch.state, sketch.settled, sketch.dispatch, searched);
  const [comparing, setComparing] = useState(false);
  const sun = useSun(mapRef, mapReady, sketch.state, sketch.blocks, selection?.geometry ?? null, lotsNear, tileStatus);
  const zones = selection?.lookup.state === 'done' ? selection.lookup.codes.zones : null;
  const standards = useStandards(sketch.state, sketch.measure, sketch.footprint, sketch.blocks, zones, selection?.geometry ?? null, selection?.neighbours ?? NO_NEIGHBOURS);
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
    <div className="app">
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
            {!notesCollapsed(sketch.state, notesOpen) && <CodesNote />}
            <SketchPanel
              state={sketch.state}
              dispatch={sketch.dispatch}
              measure={sketch.measure}
              footprint={sketch.footprint}
              blocks={sketch.blocks}
              apartments={sketch.apartments}
              standards={standards}
              frame={sketch.frame}
              notesOpen={notesOpen}
              onToggleNotes={() => setNotesOpen((open) => !open)}
              penOnly={sketch.penOnly}
              onPenOnly={sketch.setPenOnly}
            />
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
          site={{ geometry: selection.geometry, neighbours: selection.neighbours, zones, frame: sketch.frame, streetDeg: sketch.streetDeg }}
          onClose={() => setComparing(false)}
        />
      )}
      {sun && <SunCard sun={sun} />}
      {selection && <EntranceMarkers mapRef={mapRef} state={sketch.state} apartments={sketch.apartments} dispatch={sketch.dispatch} />}
      {selection && <BuildingToolbar mapRef={mapRef} state={sketch.state} blocks={sketch.blocks} canUndo={sketch.canUndo} canRedo={sketch.canRedo} dispatch={sketch.dispatch} />}

      <footer className="credit">
        Contains Vicmap Property, Address and Planning data © State of Victoria, licensed CC BY 4.0. Basemap ©
        OpenStreetMap contributors via OpenFreeMap. Parcel accuracy is indicative only.{' '}
        <span className="nav-hint" data-testid="nav-hint" title={NAV_HINT_TITLE}>
          {NAV_HINT_LABEL}
        </span>
      </footer>
    </div>
  );
}
