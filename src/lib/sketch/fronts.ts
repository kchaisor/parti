import type { Position } from '../geo';
import { EPS, pointOf, type Axis } from './corridors';
import { storeysAt, type FloorPlate } from './floorPlate';
import type { Metres } from './projection';
import { sorted } from './rows';

const PROBE_M = 0.1;
/** Shorter than this is a jog in the wall, not a front. */
const MIN_FRONT_M = 1;

/** The straight outside wall a home, shop or office is measured along. */
export interface Front {
  wall: [Position, Position];
  /** As drawn, to the middle of the walls between homes. */
  widthM: number;
}

/** The longest outside wall running this way round a squared-up outline. Open air over a lower block counts as outside. */
function longestWall(plate: FloorPlate, level: number, ring: Metres[], axis: Axis): [Metres, Metres] | null {
  const across = (1 - axis) as Axis;
  let best: [Metres, Metres] | null = null;
  let most = MIN_FRONT_M;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    if (Math.abs(p[across] - q[across]) > EPS) return;
    const c = p[across];
    const [from, to] = [Math.min(p[axis], q[axis]), Math.max(p[axis], q[axis])];
    const marks = sorted([from, to, ...(axis === 0 ? plate.xs : plate.ys).filter((v) => v > from && v < to)]);
    let start = from;
    for (let k = 1; k < marks.length; k++) {
      const middle = (marks[k - 1] + marks[k]) / 2;
      if (![-PROBE_M, PROBE_M].some((d) => storeysAt(plate, pointOf(axis, middle, c + d)) < level)) start = marks[k];
      else if (marks[k] - start > most + EPS) [best, most] = [[pointOf(axis, start, c), pointOf(axis, marks[k], c)], marks[k] - start];
    }
  });
  return best;
}

/** Where a home's width is read: its outside wall along the wing, or its end wall when that is the only one. */
export function frontOf(plate: FloorPlate, level: number, ring: Metres[], axis: Axis): Front | null {
  const wall = longestWall(plate, level, ring, axis) ?? longestWall(plate, level, ring, (1 - axis) as Axis);
  if (!wall) return null;
  // Beside a bend the wall is shorter or longer than on the plate, so its two ends are read off the wall as drawn.
  const drawn = plate.toDrawn(wall);
  const apart = (k: number) => Math.hypot(drawn[k][0] - drawn[0][0], drawn[k][1] - drawn[0][1]);
  const end = drawn.reduce((far, _, k) => (apart(k) > apart(far) ? k : far), 0);
  const onMap = plate.drawnOnMap(wall);
  return { wall: [onMap[0], onMap[end]], widthM: apart(end) };
}
