import type { PolygonGeometry, Position } from '../geo';
import { centreOf, hasRoom, moverOf, quarter } from './placing';
import { localProjector, type Metres } from './projection';
import { outersOf } from './pushPull';

/** A building turned further than this from every boundary was meant to be at an angle. */
const MOST_TURN_DEG = 25;
/** Walls or boundaries this close in direction count as one. The longest of them sets it. */
const SAME_WAY_DEG = 6;
/** Shorter boundaries, such as a corner splay or the steps of a curve, are not worth lining up with. */
const MIN_SHARE = 0.15;
const UNCHANGED_DEG = 0.05;
/** Turning can push a corner over the boundary. The building then moves back by up to this much. */
const NUDGE_STEP_M = 0.25;
const MOST_NUDGE_M = 3;
const NUDGE_WAYS = 16;

interface Way {
  deg: number;
  length: number;
}

/** The directions that lines run in, longest in total first. Lines square to each other count as the same direction. */
function mainWays(rings: Metres[][]): Way[] {
  let left = rings
    .flatMap((ring) =>
      ring.map((p, i): Way => {
        const q = ring[(i + 1) % ring.length];
        return { deg: (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI, length: Math.hypot(q[0] - p[0], q[1] - p[1]) };
      }),
    )
    .sort((a, b) => b.length - a.length);
  const total = left.reduce((n, w) => n + w.length, 0);
  const ways: Way[] = [];
  while (left.length) {
    const { deg } = left[0];
    const same = (w: Way) => Math.abs(quarter(w.deg - deg)) <= SAME_WAY_DEG;
    ways.push({ deg, length: left.filter(same).reduce((n, w) => n + w.length, 0) });
    left = left.filter((w) => !same(w));
  }
  return ways.filter((w) => w.length >= MIN_SHARE * total).sort((a, b) => b.length - a.length);
}

/** Turns a drawn outline so its walls run along and square to the site. null when it already does, or was clearly drawn at an angle. */
export function alignToSite(ring: Position[], parcel: PolygonGeometry, others: Position[][] = []): Position[] | null {
  const { project } = localProjector(ring[0]);
  const [walls] = mainWays([ring.map(project)]);
  if (!walls) return null;
  const turnDeg = mainWays(outersOf(parcel, project))
    .map((way) => quarter(way.deg - walls.deg))
    .reduce((best, d) => (Math.abs(d) < Math.abs(best) ? d : best), Infinity);
  if (Math.abs(turnDeg) > MOST_TURN_DEG || Math.abs(turnDeg) < UNCHANGED_DEG) return null;

  const about = centreOf(ring);
  const placed = (shift: Metres) => ring.map(moverOf({ shift, turnDeg, about }));
  const turned = placed([0, 0]);
  if (hasRoom(turned, parcel, others) || !hasRoom(ring, parcel, others)) return turned;
  for (let by = NUDGE_STEP_M; by <= MOST_NUDGE_M; by += NUDGE_STEP_M) {
    for (let i = 0; i < NUDGE_WAYS; i++) {
      const way = (i * 2 * Math.PI) / NUDGE_WAYS;
      const nudged = placed([by * Math.cos(way), by * Math.sin(way)]);
      if (hasRoom(nudged, parcel, others)) return nudged;
    }
  }
  return turned;
}
