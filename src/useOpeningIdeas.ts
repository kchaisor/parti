import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { OpeningJob } from './openingWorker';
import { heightsOf } from './lib/sketch/floors';
import { splitOf, type Closed } from './lib/sketch/state';
import { suggestOpenings, type Measurer, type OpeningFigures, type OpeningIdeas, type OpeningQuery } from './lib/sketch/suggestOpenings';

const MOST_WORKERS = 4;

/** Several workers sharing one queue. */
function startPool(query: OpeningQuery): { measure: Measurer; stop: () => void } {
  const count = Math.max(1, Math.min(MOST_WORKERS, (navigator.hardwareConcurrency || 2) - 1));
  type Waiting = { job: OpeningJob; done: (f: OpeningFigures) => void; failed: (e: Error) => void };
  const queue: Waiting[] = [];
  let id = 0;
  const workers = Array.from({ length: count }, () => {
    const worker = new Worker(new URL('./openingWorker.ts', import.meta.url), { type: 'module' });
    let current: Waiting | undefined;
    const next = () => {
      if (current) return;
      current = queue.shift();
      if (current) worker.postMessage(current.job);
    };
    worker.onmessage = ({ data }: MessageEvent<{ id: number; figures: OpeningFigures }>) => {
      const finished = current;
      current = undefined;
      finished?.done(data.figures);
      next();
    };
    worker.onerror = () => {
      const lost = current;
      current = undefined;
      for (const w of [...(lost ? [lost] : []), ...queue.splice(0)]) w.failed(new Error('worker'));
    };
    return { worker, next };
  });
  return {
    measure: (openings, effort) =>
      new Promise((done, failed) => {
        queue.push({ job: { id: ++id, query, openings, effort }, done, failed });
        workers.forEach((w) => w.next());
      }),
    stop: () => workers.forEach((w) => w.worker.terminate()),
  };
}

export type IdeaSearch = { kind: 'idle' } | { kind: 'looking'; share: number } | ({ kind: 'found' } & OpeningIdeas) | { kind: 'failed' };

/** Looks for the openings that would help this building. Any change to the building ends the search and clears what it found. */
export function useOpeningIdeas(state: Closed, streetDeg: number | null): { search: IdeaSearch; look: () => void } {
  const { ring, split, steps, openings, suggestions, uses, layout, entrances } = state;
  const query = useMemo((): OpeningQuery => ({ ring, split: splitOf(state), steps, openings, heights: heightsOf(state), layout, entrances, uses, streetDeg }), [ring, split, steps, openings, suggestions, uses, layout, entrances, streetDeg]);
  const [result, setResult] = useState<{ of: OpeningQuery; search: IdeaSearch } | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => {
    stop.current?.();
    stop.current = null;
  }, [query]);
  const look = useCallback(() => {
    stop.current?.();
    let live = true;
    const set = (search: IdeaSearch) => live && setResult({ of: query, search });
    try {
      const pool = startPool(query);
      stop.current = () => {
        live = false;
        pool.stop();
      };
      set({ kind: 'looking', share: 0 });
      suggestOpenings(query, pool.measure, (share) => set({ kind: 'looking', share }))
        .then((found) => set({ kind: 'found', ...found }), () => set({ kind: 'failed' }))
        .finally(pool.stop);
    } catch {
      set({ kind: 'failed' });
    }
  }, [query]);
  return { search: result?.of === query ? result.search : { kind: 'idle' }, look };
}
