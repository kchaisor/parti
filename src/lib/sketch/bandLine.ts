import type { Position } from '../geo';
import { selfIntersects } from './clip';
import { polygonAreaM2 } from './measure';
import { localProjector, type Metres } from './projection';
import { DUPLICATE_POINT_M, MIN_OUTLINE_AREA_M2 } from './tolerances';

/** The width of a building drawn as a line. 14 m suits homes that run from front to back. */
export const LINE_WIDTH_M = 14;
export const MIN_LINE_WIDTH_M = 5;
export const MAX_LINE_WIDTH_M = 40;
export const validLineWidth = (n: number) => Number.isFinite(n) && n >= MIN_LINE_WIDTH_M && n <= MAX_LINE_WIDTH_M;

/** A bend sharper than this leaves a long spike on the outside. */
const SHARPEST_TURN_DEG = 120;
export const LINE_CROSSES = 'The building would run into itself. Make the legs longer, the bends gentler or the width smaller.';

/** The outline of a building this wide with the line down its middle, or null when it would run into itself. */
export function bandRing(line: Position[], widthM: number): Position[] | null {
  if (!line.length) return null;
  const { project, unproject } = localProjector(line[0]);
  const points = line.map(project).filter((p, i, all) => i === 0 || Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) > DUPLICATE_POINT_M);
  if (points.length < 2) return null;
  const legs = points.slice(1).map((q, i): Metres => {
    const [dx, dy] = [q[0] - points[i][0], q[1] - points[i][1]];
    const length = Math.hypot(dx, dy);
    return [dx / length, dy / length];
  });
  const half = widthM / 2;
  const side = (sign: 1 | -1): Metres[] | null => {
    const out: Metres[] = [];
    for (const [i, p] of points.entries()) {
      const [before, after] = [legs[i - 1] ?? legs[i], legs[i] ?? legs[i - 1]];
      const along = before[0] * after[0] + before[1] * after[1];
      if (along < Math.cos((SHARPEST_TURN_DEG * Math.PI) / 180) - 1e-9) return null;
      // Where the two offset walls meet.
      const reach = (sign * half) / (1 + along);
      out.push([p[0] - (before[1] + after[1]) * reach, p[1] + (before[0] + after[0]) * reach]);
    }
    // A leg shorter than the bend it makes would turn back on itself.
    return out.slice(1).every((q, i) => (q[0] - out[i][0]) * legs[i][0] + (q[1] - out[i][1]) * legs[i][1] > 0) ? out : null;
  };
  const [left, right] = [side(1), side(-1)];
  if (!left || !right) return null;
  const ring = [...left, ...right.reverse()];
  if (selfIntersects(ring)) return null;
  const outline = ring.map(unproject);
  return polygonAreaM2(outline) >= MIN_OUTLINE_AREA_M2 ? outline : null;
}
