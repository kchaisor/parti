import type { Metres } from './projection';

/** Where two straight wings meet at an angle that is not close to square. The seam runs from the inner corner to the outer wall, half way between the two. */
export interface Bend {
  inner: Metres;
  outer: Metres;
  /** The outer corner. The same as `outer` when both wings are as wide as each other. */
  corner: Metres;
  /** Which way the walls run into the inner corner, and out of it. */
  into: Metres;
  out: Metres;
}

/** Walls may lean this far off square and still be laid out. */
export const SKEW_DEG = 12;
/** Gentler than this is a leaning wall, not a bend. */
const MIN_TURN_DEG = 4;
/** Sharper than this, the inside of the bend is too pinched to use. */
const MAX_TURN_DEG = 121;
/** The inner and outer walls of a wing are this close to parallel. A dragged corner tilts one a little. */
const PARALLEL_DEG = 10;
/** Wings this close in width meet corner to corner. */
const SAME_WIDTH_M = 0.05;

const RAD = 180 / Math.PI;
const cross = (a: Metres, b: Metres) => a[0] * b[1] - a[1] * b[0];
const dot = (a: Metres, b: Metres) => a[0] * b[0] + a[1] * b[1];
const minus = (a: Metres, b: Metres): Metres => [a[0] - b[0], a[1] - b[1]];
const unit = (v: Metres): Metres => { const n = Math.hypot(...v) || 1; return [v[0] / n, v[1] / n]; };
const turnDeg = (a: Metres, b: Metres) => Math.atan2(cross(a, b), dot(a, b)) * RAD;

const angled = (deg: number) => deg >= MIN_TURN_DEG && deg <= MAX_TURN_DEG && Math.abs(deg - 90) > SKEW_DEG;

/** The bends in an outline that runs counter-clockwise. */
export function bendsOf(ring: Metres[]): Bend[] {
  const n = ring.length;
  const dirs = ring.map((p, i) => unit(minus(ring[(i + 1) % n], p)));
  const before = (i: number) => dirs[(i + n - 1) % n];
  return ring.flatMap((inner, i): Bend[] => {
    const [into, out] = [before(i), dirs[i]];
    const turn = -turnDeg(into, out);
    if (!angled(turn)) return [];
    const way = unit([-into[1] - out[1], into[0] + out[0]]);
    // The first wall the seam meets.
    let far = Infinity;
    let hit = -1;
    ring.forEach((a, k) => {
      if (k === i || (k + 1) % n === i) return;
      const e = minus(ring[(k + 1) % n], a);
      const den = cross(way, e);
      if (Math.abs(den) < 1e-9) return;
      const t = cross(minus(a, inner), e) / den;
      const s = cross(minus(a, inner), way) / den;
      if (t > 1e-6 && t < far - 1e-9 && s >= -1e-6 && s <= 1 + 1e-6) [far, hit] = [t, k];
    });
    // The outer corner is at one end of that wall, and its walls run back the other way.
    const at = hit < 0 ? undefined : [hit, (hit + 1) % n].find((k) => Math.abs(turnDeg(before(k), [-out[0], -out[1]])) <= PARALLEL_DEG && Math.abs(turnDeg(dirs[k], [-into[0], -into[1]])) <= PARALLEL_DEG);
    if (at === undefined) return [];
    const corner = ring[at];
    const width = (wall: Metres) => Math.abs(cross(wall, minus(corner, inner)));
    const same = Math.abs(width(into) - width(out)) <= SAME_WIDTH_M;
    return [{ inner, outer: same ? corner : [inner[0] + way[0] * far, inner[1] + way[1] * far], corner, into, out }];
  });
}
