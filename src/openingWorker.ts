import type { Opening } from './lib/sketch/openings';
import { EFFORT } from './lib/sketch/stairs';
import { openingFigures, type OpeningQuery } from './lib/sketch/suggestOpenings';

export interface OpeningJob {
  id: number;
  query: OpeningQuery;
  openings: Opening[] | undefined;
  effort: 'full' | 'draft';
}

/** Lays the apartments out away from the page, so it stays smooth while many are tried. */
const scope = self as unknown as { onmessage: (e: MessageEvent<OpeningJob>) => void; postMessage: (m: unknown) => void };
scope.onmessage = ({ data: { id, query, openings, effort } }) => scope.postMessage({ id, figures: openingFigures(query, openings, EFFORT[effort]) });
