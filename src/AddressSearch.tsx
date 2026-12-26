import { useEffect, useRef, useState } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { shouldSearch } from './lib/addressQuery';
import { searchAddresses, type AddressHit } from './lib/net/address';

type State =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'results'; hits: AddressHit[] }
  | { state: 'failed'; message: string };

interface Props {
  mapRef: { current: MapLibreMap | null };
  onPick?: (hit: AddressHit) => void;
}

export function AddressSearch({ mapRef, onPick }: Props) {
  const [text, setText] = useState('');
  const [result, setResult] = useState<State>({ state: 'idle' });
  const abort = useRef<AbortController | null>(null);
  const picked = useRef<string | null>(null);

  useEffect(() => {
    abort.current?.abort();
    if (!shouldSearch(text, picked.current)) {
      setResult({ state: 'idle' });
      return;
    }
    const controller = new AbortController();
    abort.current = controller;
    setResult({ state: 'loading' });
    const timer = window.setTimeout(() => {
      searchAddresses(text, controller.signal).then(
        (hits) => {
          if (!controller.signal.aborted) setResult({ state: 'results', hits });
        },
        (error: unknown) => {
          if (!controller.signal.aborted) {
            setResult({ state: 'failed', message: error instanceof Error ? error.message : String(error) });
          }
        },
      );
    }, 450);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [text]);

  const go = (hit: AddressHit) => {
    picked.current = hit.label;
    setText(hit.label);
    setResult({ state: 'idle' });
    onPick?.(hit);
    mapRef.current?.flyTo({ center: [hit.lng, hit.lat], zoom: 18, pitch: 0, bearing: 0, essential: true });
  };

  return (
    <div className="search">
      <input
        type="search"
        aria-label="Search Victorian address"
        placeholder="Number, street, suburb: 101 Brunswick Street Fitzroy"
        value={text}
        onChange={(e) => {
          picked.current = null;
          setText(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && result.state === 'results' && result.hits[0]) go(result.hits[0]);
        }}
      />
      {result.state === 'loading' && <p className="note">Searching Vicmap Address…</p>}
      {result.state === 'failed' && (
        <p className="note error" role="alert">
          Address search failed: {result.message}
        </p>
      )}
      {result.state === 'results' && result.hits.length === 0 && (
        <p className="note">No Vicmap Address matches. Check the number, street and suburb.</p>
      )}
      {result.state === 'results' && result.hits.length > 0 && (
        <ul>
          {result.hits.map((hit) => (
            <li key={hit.label}>
              <button type="button" onClick={() => go(hit)}>
                {hit.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
