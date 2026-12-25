import { pointSegmentDistance } from './measure';
import type { Metres } from './projection';

const GRID = 24;
const REFINE_STEPS = 6;

/** Twice the distance from the most buried point of the floor to the nearest outside wall. */
export function plateDepthM(ring: Metres[]): number {
  const walls = ring.map((p, i): [Metres, Metres] => [p, ring[(i + 1) % ring.length]]);
  const depthAt = (p: Metres) => {
    let inside = false;
    let d = Infinity;
    for (const w of walls) {
      const [[xi, yi], [xj, yj]] = w;
      if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
      d = Math.min(d, pointSegmentDistance(p, w));
    }
    return inside ? d : 0;
  };
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  let step: Metres = [(x1 - x0) / GRID, (y1 - y0) / GRID];
  let best: Metres = [(x0 + x1) / 2, (y0 + y1) / 2];
  let bestD = depthAt(best);
  const tryAt = (p: Metres) => {
    const d = depthAt(p);
    if (d > bestD) [best, bestD] = [p, d];
  };
  for (let i = 0; i <= GRID; i++) for (let j = 0; j <= GRID; j++) tryAt([x0 + i * step[0], y0 + j * step[1]]);
  for (let k = 0; k < REFINE_STEPS; k++) {
    step = [step[0] / 2, step[1] / 2];
    const [cx, cy] = best;
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) tryAt([cx + i * step[0], cy + j * step[1]]);
  }
  return 2 * bestD;
}
