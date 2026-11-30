import { useRef } from 'react';
import { AddressSearch } from './AddressSearch';
import { useParcelMap } from './useParcelMap';

const planningSchemes = 'https://planning-schemes.app.planning.vic.gov.au/';

export function App() {
  const container = useRef<HTMLDivElement>(null);
  const { mapRef, tileStatus, selection, mapError, clearSelection, retryLookup } = useParcelMap(container);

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
          <h2>Selected parcel</h2>
          <p className="muted">Vicmap Property PFI {selection.pfi}</p>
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
            Codes only, from the parcel point clicked. Schedule numbers are not shown; read them in the{' '}
            <a href={planningSchemes} target="_blank" rel="noreferrer">
              planning scheme
            </a>
            .
          </p>
          <button type="button" onClick={clearSelection}>
            Clear and return to plan
          </button>
        </aside>
      )}

      <footer className="credit">
        Contains Vicmap Property, Address and Planning data © State of Victoria, licensed CC BY 4.0. Basemap ©
        OpenStreetMap contributors via OpenFreeMap. Parcel accuracy is indicative only.
      </footer>
    </div>
  );
}
