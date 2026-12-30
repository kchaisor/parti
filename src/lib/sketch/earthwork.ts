import { insideRing } from './clip';
import type { Metres } from './projection';

/** The rectangle round a shape: `u` runs along it, and a point is `along` u and `across` to its left. */
export interface Frame {
  u: Metres;
  a0: number;
  c0: number;
  length: number;
  depth: number;
}

const ALONG_M = 1;
const ACROSS_M = 2;
/** Samples sit this far in from the edges, so they are inside the walls. */
const INSET = 0.02;

export interface Stand {
  /** Cubic metres dug out and built up. */
  m3: number;
  floorM: number;
  /** The deepest dig, which is also the tallest build-up, because the floor is halfway. */
  digM: number;
}

/**
 * Cubic metres dug out and built up to stand one level floor on the ground between two places along a run. The floor is
 * halfway between the lowest and highest ground there, as it is for a real block. The ground is looked up once, here.
 */
export function earthwork(at: (m: Metres) => number, ring: Metres[], { u, a0, c0, length, depth }: Frame): (from: number, to: number) => Stand {
  const columns = Math.max(1, Math.round(length / ALONG_M));
  const rows = Math.max(2, Math.round(depth / ACROSS_M) + 1);
  const cellM2 = (length / columns) * (depth / rows);
  const heights = Array.from({ length: columns }, (_, i) => {
    const a = a0 + ((i + 0.5) / columns) * length;
    return Array.from({ length: rows }, (__, j) => c0 + depth * (INSET + (1 - 2 * INSET) * (j / (rows - 1)))).flatMap((c) => {
      const p: Metres = [u[0] * a - u[1] * c, u[1] * a + u[0] * c];
      return insideRing(p, ring) ? [at(p)] : [];
    });
  });
  const lows = heights.map((h) => Math.min(...h));
  const highs = heights.map((h) => Math.max(...h));
  return (from, to) => {
    const first = Math.min(columns - 1, Math.floor((from / length) * columns + 1e-6));
    const last = Math.max(first + 1, Math.min(columns, Math.round((to / length) * columns)));
    let [low, high] = [Infinity, -Infinity];
    for (let i = first; i < last; i++) [low, high] = [Math.min(low, lows[i]), Math.max(high, highs[i])];
    if (low === Infinity) return { m3: 0, floorM: 0, digM: 0 };
    const floor = (low + high) / 2;
    let sum = 0;
    for (let i = first; i < last; i++) for (const z of heights[i]) sum += Math.abs(z - floor);
    return { m3: sum * cellM2, floorM: floor, digM: (high - low) / 2 };
  };
}
