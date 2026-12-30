import type { Position } from './geo';
import type { Contour } from './site';
import { localProjector } from './sketch/projection';

/** A surveyed height at one point, such as a hilltop between contours. */
export interface SpotHeight {
  at: Position;
  altitudeM: number;
}

/** The ground around a lot. Heights are metres above sea level (AHD), as Vicmap gives them. */
export interface Ground {
  /** Past the edge of what was loaded, the ground runs on level. */
  at(p: Position): number;
  /** The ground in the middle of the lot. The map is drawn from here, so the lot stays put as the ground takes shape. */
  datumM: number;
  /** The step between contours. */
  intervalM: number;
  contours: Contour[];
}

const CELL_M = 4;
/** Coarse to fine: each pass starts from the one before, so slopes far from any contour settle quickly. */
const PASSES = [32, 16, 8, 4, 2, 1];
const SWEEPS = 60;
/** The finest pass starts close to its answer, and is by far the slowest. */
const LAST_SWEEPS = 24;
const OVER_RELAX = 1.7;
/** Keeps a contour that runs through a grid point from dividing by zero. */
const LEAST_GAP = 1e-3;

interface Grid {
  n: number;
  cellM: number;
  z: Float64Array;
}

type Sampler = (x: number, y: number) => number;

function sampler({ n, cellM, z }: Grid): Sampler {
  return (x, y) => {
    const [u, v] = [x, y].map((m) => Math.min(n - 1, Math.max(0, m / cellM + (n - 1) / 2)));
    const [i, j] = [Math.min(n - 2, Math.floor(u)), Math.min(n - 2, Math.floor(v))];
    const [s, t] = [u - i, v - j];
    const k = j * n + i;
    return (1 - t) * ((1 - s) * z[k] + s * z[k + 1]) + t * ((1 - s) * z[k + n] + s * z[k + n + 1]);
  };
}

interface Line {
  z: number;
  points: [number, number][];
}

/**
 * Stretches a smooth sheet between the contours. Each grid point looks along the grid to its four neighbours, or to a
 * contour if one crosses first, so the sheet meets every contour where it really runs and not at the nearest grid point.
 */
function stretch(lines: Line[], spots: { x: number; y: number; z: number }[], n: number, cellM: number, sweeps: number, start: Sampler): Grid {
  const count = n * n;
  const half = (n - 1) / 2;
  // West, east, south, north: how far to what is met, in cells, and its height if it is a contour.
  const gap = [0, 1, 2, 3].map(() => new Float32Array(count).fill(1));
  const met = [0, 1, 2, 3].map(() => new Float32Array(count).fill(NaN));
  const meet = (way: number, k: number, d: number, z: number) => {
    if (d > gap[way][k]) return;
    gap[way][k] = Math.max(LEAST_GAP, d);
    met[way][k] = z;
  };
  /** Where a segment crosses the grid lines of one direction. `step` is along the crossed line. */
  const cross = (a0: number, b0: number, a1: number, b1: number, z: number, index: (line: number, along: number) => number, back: number, ahead: number) => {
    if (a0 === a1) return;
    for (let line = Math.max(0, Math.ceil(Math.min(a0, a1))); line <= Math.min(n - 1, Math.floor(Math.max(a0, a1))); line++) {
      const b = b0 + ((line - a0) / (a1 - a0)) * (b1 - b0);
      const from = Math.floor(b);
      if (from < 0 || from >= n - 1) continue;
      meet(ahead, index(line, from), b - from, z);
      meet(back, index(line, from + 1), from + 1 - b, z);
    }
  };
  for (const { z, points } of lines) {
    for (let p = 1; p < points.length; p++) {
      const [x0, y0, x1, y1] = [points[p - 1][0], points[p - 1][1], points[p][0], points[p][1]].map((m) => m / cellM + half);
      cross(x0, y0, x1, y1, z, (i, j) => j * n + i, 2, 3);
      cross(y0, x0, y1, x1, z, (j, i) => j * n + i, 0, 1);
    }
  }
  const z = Float64Array.from({ length: count }, (_, k) => start(((k % n) - half) * cellM, (Math.floor(k / n) - half) * cellM));
  const fixed = new Uint8Array(count);
  for (const s of spots) {
    const [i, j] = [Math.round(s.x / cellM + half), Math.round(s.y / cellM + half)];
    if (i < 0 || j < 0 || i >= n || j >= n) continue;
    z[j * n + i] = s.z;
    fixed[j * n + i] = 1;
  }
  const [gw, ge, gs, gn] = gap;
  const [mw, me, ms, mn] = met;
  for (let sweep = 0; sweep < sweeps; sweep++) {
    for (let j = 0, k = 0; j < n; j++) {
      for (let i = 0; i < n; i++, k++) {
        if (fixed[k]) continue;
        // At the edge of the grid the sheet runs out level, as if mirrored.
        const w = mw[k] === mw[k] ? mw[k] : z[i > 0 ? k - 1 : k + 1];
        const e = me[k] === me[k] ? me[k] : z[i < n - 1 ? k + 1 : k - 1];
        const s = ms[k] === ms[k] ? ms[k] : z[j > 0 ? k - n : k + n];
        const t = mn[k] === mn[k] ? mn[k] : z[j < n - 1 ? k + n : k - n];
        const across = 1 / (gw[k] * ge[k]);
        const along = 1 / (gs[k] * gn[k]);
        const level = (across * (w * ge[k] + e * gw[k])) / (gw[k] + ge[k]) + (along * (s * gn[k] + t * gs[k])) / (gs[k] + gn[k]);
        z[k] += OVER_RELAX * (level / (across + along) - z[k]);
      }
    }
  }
  return { n, cellM, z };
}

/** What was measured around a lot, before the ground between is worked out. */
export interface Survey {
  contours: Contour[];
  spots: SpotHeight[];
  centre: Position;
  reachM: number;
}

/** The ground within `reachM` of a point, or null when there are too few contours to tell its shape. */
export function groundFrom({ contours, spots, centre, reachM }: Survey): Ground | null {
  const altitudes = [...new Set(contours.map((c) => c.altitudeM))].sort((a, b) => a - b);
  if (altitudes.length < 2) return null;
  const { project } = localProjector(centre);
  const lines = contours.map((c): Line => ({ z: c.altitudeM, points: c.line.map((p) => project([p[0], p[1]])) }));
  const points = spots.map((s) => {
    const [x, y] = project(s.at);
    return { x, y, z: s.altitudeM };
  });
  const middle = altitudes[altitudes.length >> 1];
  let height: Sampler = () => middle;
  for (const pass of PASSES) {
    const cellM = CELL_M * pass;
    height = sampler(stretch(lines, points, 2 * Math.ceil(reachM / cellM) + 1, cellM, pass === 1 ? LAST_SWEEPS : SWEEPS, height));
  }
  return {
    at: (p) => height(...project(p)),
    datumM: height(0, 0),
    intervalM: Math.min(...altitudes.slice(1).map((a, i) => a - altitudes[i])),
    contours,
  };
}

/** How a building meets the ground. All in metres above sea level. */
export interface Footing {
  /** The ground floor: halfway between the lowest and highest ground at its walls, so it digs in as much as it stands out. */
  floorM: number;
  lowM: number;
  highM: number;
}

const WALL_STEP_M = 1;

function range(ground: Ground, ring: Position[]): [number, number] {
  const { project } = localProjector(ring[0]);
  let [low, high] = [Infinity, -Infinity];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const [p, q] = [project(a), project(b)];
    const steps = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / WALL_STEP_M));
    for (let k = 0; k < steps; k++) {
      const z = ground.at([a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps]);
      low = Math.min(low, z);
      high = Math.max(high, z);
    }
  });
  return [low, high];
}

/** Outlines never change in place, and the map asks for the same one on every frame. */
const footings = new WeakMap<Ground, WeakMap<Position[], Footing>>();

export function footingOf(ground: Ground, ring: Position[]): Footing {
  let known = footings.get(ground);
  if (!known) footings.set(ground, (known = new WeakMap()));
  let footing = known.get(ring);
  if (!footing) {
    const [lowM, highM] = range(ground, ring);
    known.set(ring, (footing = { floorM: (lowM + highM) / 2, lowM, highM }));
  }
  return footing;
}

/** How far the ground at the walls of one block falls below the building's ground floor. Heights are measured from there. */
export type DropUnder = (outline: Position[], block: Position[]) => number;
export const dropUnder = (ground: Ground | null): DropUnder => (outline, block) => (ground ? Math.max(0, footingOf(ground, outline).floorM - footingOf(ground, block).lowM) : 0);
