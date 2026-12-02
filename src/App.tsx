import { useRef } from 'react';
import { SketchPanel } from './SketchPanel';
import { useSketch } from './useSketch';
import { PLANNING_SCHEMES_URL } from './lib/planningLinks';
import { AddressSearch } from './AddressSearch';
import { useParcelMap } from './useParcelMap';
import type { PolygonGeometry } from './lib/geo';

const NO_NEIGHBOURS: PolygonGeometry[] = [];

export function App() {
  const container = useRef<HTMLDivElement>(null);
  const selectionLocked = useRef(false);
  const { mapRef, mapReady, tileStatus, selection, mapError, clearSelection, retryLookup } = useParcelMap(container, selectionLocked);
  const sketch = useSketch(mapRef, mapReady, selectionLocked, selection?.pfi ?? null, selection?.geometry ?? null, selection?.neighbours ?? NO_NEIGHBOURS);
  const zones = selection?.lookup.state === 'done' ? selection.lookup.codes.zones : null;

  return (
    <div className="app">
      <div ref={container} className="map" />
      <header className="topbar">
        <h1>Parti</h1>
        <AddressSearch mapRef={mapRef} />
      </header>

      <div className="status" role="status">
        {tileStatus.state === 'zoom' && 'Zoom in to street level to see Vicmap Property parcels.'}
        {tileStatus.state === 'loading' && 'Loading Vicmap Property parcels…'}
        {tileStatus.state === 'ready' && `${tileStatus.count} parcels loaded. Hover to highlight, click to select.`}
        {tileStatus.state === 'failed' && <span className="error">Parcels: {tileStatus.message}</span>}
        {mapError && <span className="error"> {mapError}</span>}
      </div>

      {selection && (
        <aside className="panel" aria-label="Selected parcel">
          <div className="panel-body">
            <h2>
              Selected parcel <span className="muted">PFI {selection.pfi}</span>
            </h2>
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
            <p className="muted">
              Codes only, from the point clicked. Schedule numbers are not shown; see the{' '}
              <a href={PLANNING_SCHEMES_URL} target="_blank" rel="noreferrer">
                planning scheme
              </a>
              .
            </p>
            <SketchPanel state={sketch.state} dispatch={sketch.dispatch} measure={sketch.measure} footprint={sketch.footprint} zones={zones} frame={sketch.frame} />
          </div>
          <div className="panel-actions">
            {sketch.state.kind === 'closed' && !sketch.state.confirmed && (
              <button
                type="button"
                className="primary"
                data-testid="confirm"
                disabled={sketch.footprint === null || sketch.footprint.kind !== 'ok'}
                onClick={() => sketch.dispatch({ type: 'confirm' })}
              >
                Confirm
              </button>
            )}
            <div className="pair">
              {sketch.state.kind === 'closed' && (
                <button type="button" className="redraw" onClick={() => sketch.dispatch({ type: 'redraw' })}>
                  Redraw
                </button>
              )}
              <button type="button" onClick={clearSelection}>
                Clear and return to plan
              </button>
            </div>
          </div>
        </aside>
      )}

      <footer className="credit">
        Contains Vicmap Property, Address and Planning data © State of Victoria, licensed CC BY 4.0. Basemap ©
        OpenStreetMap contributors via OpenFreeMap. Parcel accuracy is indicative only.
      </footer>
    </div>
  );
}
