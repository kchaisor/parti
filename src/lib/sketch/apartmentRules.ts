/**
 * Sizes used to break a building into apartments.
 * Room widths are the Victorian ones (Clauses 55.03, 57.03 and 58.07). Travel distances are the National Construction Code's
 * (NCC 2022 Volume One, D2D3, D2D5 and D2D6, without the sprinkler concessions). Everything marked "guess" is Parti's own.
 */
import { LIVING_WIDTH, ROOM_DEPTH } from './standards';

export type HomeKind = 'studio' | 'one' | 'two' | 'three';

/** Narrowest bedroom, clear of walls. */
const BEDROOM_WIDTH_M = 3;
/** Guess. */
const WALL_M = 0.2;

export interface HomeSize {
  kind: HomeKind;
  label: string;
  short: string;
  /** Outside wall needed to give the living room and every bedroom its own window. */
  windowWallM: number;
  /** Guesses: Victoria sets no smallest apartment. */
  minM2: number;
  idealM2: number;
}

const windowWall = (livingM: number, bedrooms: number) => livingM + bedrooms * BEDROOM_WIDTH_M + (bedrooms + 1) * WALL_M;

export const HOME_SIZES: readonly HomeSize[] = [
  { kind: 'studio', label: 'Studio', short: 'Studio', windowWallM: windowWall(LIVING_WIDTH.oneBedM, 0), minM2: 37, idealM2: 40 },
  { kind: 'one', label: '1 bedroom', short: '1 bed', windowWallM: windowWall(LIVING_WIDTH.oneBedM, 1), minM2: 50, idealM2: 55 },
  { kind: 'two', label: '2 bedrooms', short: '2 bed', windowWallM: windowWall(LIVING_WIDTH.twoBedM, 2), minM2: 70, idealM2: 80 },
  { kind: 'three', label: '3 bedrooms', short: '3 bed', windowWallM: windowWall(LIVING_WIDTH.twoBedM, 3), minM2: 90, idealM2: 105 },
];
export const homeSize = (kind: HomeKind) => HOME_SIZES.find((h) => h.kind === kind)!;

/** Guesses. The deepest home is the longest open-plan room plus an entry and bathroom behind it. */
export const CORRIDOR_M = 1.5;
export const MIN_HOME_DEPTH_M = 5.5;
export const MAX_HOME_DEPTH_M = ROOM_DEPTH.openPlanM + 2;
/** From this depth a block takes homes on both sides of its corridor. */
export const DOUBLE_LOADED_M = CORRIDOR_M + 2 * MIN_HOME_DEPTH_M;
export const SINGLE_LOADED_M = CORRIDOR_M + MIN_HOME_DEPTH_M;

/** Guesses, walls included. Widths run along the corridor. */
export const STAIR = { widthM: 2.8, depthM: 5.5 };
export const LIFT = { widthM: 2.5, depthM: 2.6 };
const GROSS_PER_HOME_M2 = 80;
const HOMES_PER_LIFT = 60;
/** From the height served and roughly how many homes share the lifts. */
export const liftsFor = (storeys: number, floorM2: number) => Math.min(4, Math.max(storeys <= 5 ? 1 : storeys <= 11 ? 2 : 3, Math.ceil((storeys * floorM2) / GROSS_PER_HOME_M2 / HOMES_PER_LIFT)));

export const EGRESS = {
  /** From a home's door to a stair, or to where it can go two ways to two stairs. */
  doorM: 6,
  /** Between alternative stairs. */
  apartMinM: 9,
  apartMaxM: 45,
  /** Above this height to the top floor, every floor needs two stairs. */
  twoStairsAboveM: 25,
};
