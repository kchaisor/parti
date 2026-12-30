/**
 * A stair that fits its core and climbs its floor: two flights side by side, a half landing at the far end, and a landing
 * at the corridor end where the door is. Everything is in metres inside the stair: `u` runs across the flights, `v` away
 * from the landing by the door.
 */
import type { Position } from '../geo';
import { STAIR } from './apartmentRules';

/** Step limits for a stair people share (NCC 2022 Volume One, D3D14, read from search excerpts). */
export const STEP = { riserMinM: 0.115, riserMaxM: 0.19, goingMinM: 0.25, slopeMinM: 0.55, slopeMaxM: 0.7, flightMinRisers: 2, flightMaxRisers: 18 };
/** Guesses. */
export const STAIR_WALL_M = 0.2;
const WELL_M = 0.2;
const COMFY_GOING_M = 0.28;
export const DOOR_M = 0.9;

/** `v0` to `v1` is the length of the flights. */
export const INSIDE = { u0: STAIR_WALL_M, u1: STAIR.widthM - STAIR_WALL_M, v0: STAIR_WALL_M, v1: STAIR.depthM - STAIR_WALL_M };
export const FLIGHT_M = (INSIDE.u1 - INSIDE.u0 - WELL_M) / 2;
/** Every landing is at least as deep as a flight is wide. */
const FAR_M = INSIDE.v1 - FLIGHT_M;
const LONGEST_FLIGHT_M = FAR_M - INSIDE.v0 - FLIGHT_M;

export interface Steps {
  /** Two, or four where a tall floor needs the stair to go round twice. */
  flights: number;
  /** In each flight. One more than its goings. */
  risers: number;
  riserM: number;
  goingM: number;
  /** The first and last risers of a flight. */
  v0: number;
  v1: number;
}

/** The steps from one floor to the next, or null for a floor too low to have proper steps. */
export function stepsFor(heightM: number): Steps | null {
  if (!Number.isFinite(heightM) || heightM <= 0) return null;
  for (let flights = 2; ; flights += 2) {
    const risers = Math.max(STEP.flightMinRisers, Math.ceil(heightM / flights / STEP.riserMaxM - 1e-6));
    const goingM = Math.min(COMFY_GOING_M, LONGEST_FLIGHT_M / (risers - 1));
    if (goingM < STEP.goingMinM - 1e-6) continue;
    const riserM = heightM / flights / risers;
    return riserM < STEP.riserMinM ? null : { flights, risers, riserM, goingM, v0: FAR_M - (risers - 1) * goingM, v1: FAR_M };
  }
}

type Spot = [u: number, v: number];
type Line = [Spot, Spot];
export interface StairDrawing {
  /** The inside of the walls, the door, the edges of the flights and the break line. */
  outline: Line[];
  treads: Line[];
  arrows: Line[];
  labels: { at: Spot; text: string }[];
  goingM: number;
}

const LEFT: [number, number] = [INSIDE.u0, INSIDE.u0 + FLIGHT_M];
const RIGHT: [number, number] = [INSIDE.u1 - FLIGHT_M, INSIDE.u1];
const middle = ([a, b]: [number, number]) => (a + b) / 2;
const chain = (spots: Spot[]): Line[] => spots.slice(1).map((s, i) => [spots[i], s]);
const treadsOf = ({ risers, goingM, v0 }: Steps, [a, b]: [number, number]): Line[] => Array.from({ length: risers }, (_, i) => [[a, v0 + i * goingM], [b, v0 + i * goingM]]);
const arrow = (u: number, from: number, to: number): Line[] => [[[u, from], [u, to]], [[u - 0.2, to - 0.32], [u, to]], [[u + 0.2, to - 0.32], [u, to]]];

/** The way in, with its leaf open flat against the wall beside it, clear of the flights. */
function doorway(doorOn: 'end' | 'side'): Line[] {
  const { u0, u1, v0, v1 } = INSIDE;
  const arc = (hinge: Spot, du: number, dv: number) =>
    chain(Array.from({ length: 7 }, (_, i): Spot => {
      const t = (i * Math.PI) / 12;
      return [hinge[0] + DOOR_M * (doorOn === 'end' ? Math.cos(t) * du : Math.sin(t) * du), hinge[1] + DOOR_M * (doorOn === 'end' ? Math.sin(t) * dv : Math.cos(t) * dv)];
    }));
  if (doorOn === 'end') {
    const free = u1 - DOOR_M;
    return [...chain([[free, 0], [free, v0], [u0, v0], [u0, v1], [u1, v1], [u1, 0]]), [[u1, v0], [u1 - 0.05, v0 + DOOR_M]], ...arc([u1, v0], -1, 1)];
  }
  const free = v0 + DOOR_M;
  return [...chain([[0, free], [u0, free], [u0, v1], [u1, v1], [u1, v0], [0, v0]]), [[u0, v0], [u0 + DOOR_M, v0 + 0.05]], ...arc([u0, v0], 1, 1)];
}

/**
 * What shows on the plan of one floor, cut about waist high: the first flight up as far as the cut, and the flights that
 * come up from the floor below. `up` and `down` are the steps to the floors above and below, where there are any.
 */
export function stairDrawing(up: Steps | null, down: Steps | null, doorOn: 'end' | 'side'): StairDrawing {
  const outline = doorway(doorOn);
  const treads: Line[] = [];
  const arrows: Line[] = [];
  const labels: StairDrawing['labels'] = [];
  const [l, r] = [middle(LEFT), middle(RIGHT)];
  const cut = up && (up.v0 + up.v1) / 2 + up.goingM / 2;
  const slant = 0.2;
  if (up && cut !== null) {
    treads.push(...treadsOf(up, LEFT).filter(([[, v]]) => v < cut - slant));
    outline.push(...chain([[LEFT[0], cut - slant], [l - 0.12, cut - 0.05], [l - 0.04, cut + 0.14], [l + 0.04, cut - 0.14], [l + 0.12, cut + 0.05], [LEFT[1], cut + slant]]));
    arrows.push(...arrow(l, up.v0 - 0.2, cut - slant - 0.08));
    labels.push({ at: [l, up.v0 - 0.5], text: 'UP' });
  }
  if (down) {
    treads.push(...treadsOf(down, LEFT).filter(([[, v]]) => cut === null || v > cut + slant), ...treadsOf(down, RIGHT));
    arrows.push(...arrow(r, down.v0 - 0.2, down.v1 - 0.1));
    labels.push({ at: [r, down.v0 - 0.5], text: 'DN' });
    const v0 = Math.min(down.v0, up?.v0 ?? Infinity);
    outline.push(...chain([[LEFT[1], v0], [LEFT[1], down.v1], [RIGHT[0], down.v1], [RIGHT[0], v0], [LEFT[1], v0]]));
  } else if (up && cut !== null) outline.push([[LEFT[1], up.v0], [LEFT[1], cut + slant]]);
  return { outline, treads, arrows, labels, goingM: Math.min(up?.goingM ?? Infinity, down?.goingM ?? Infinity) };
}

/** A place inside a stair on the map. Its ring starts at the door, runs across the flights, then away from the landing. */
export const inStair =
  ([a, b, , d]: Position[]) =>
  ([u, v]: Spot): Position =>
    [0, 1].map((k) => a[k] + ((b[k] - a[k]) * u) / STAIR.widthM + ((d[k] - a[k]) * v) / STAIR.depthM) as Position;
