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

export type PremisesKind = 'shop' | 'office' | 'town2' | 'town3';

/** What the packer needs to know. Areas are on one floor. */
export interface UnitSize<K extends string = HomeKind | PremisesKind> {
  kind: K;
  label: string;
  short: string;
  /** Outside wall needed to give the living room and every bedroom its own window. For a shop or office, its frontage. */
  windowWallM: number;
  /** Guesses: Victoria sets no smallest apartment. */
  minM2: number;
  idealM2: number;
}
export type HomeSize = UnitSize<HomeKind>;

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

/** What a floor, or part of one, is for. Townhouses take the whole of the bottom two floors. */
export type FloorUse = 'apartments' | 'shops' | 'offices' | 'townhouses';
export const TOWNHOUSE_FLOORS = 2;

/** Living room below and two bedrooms above. The third bedroom sits beside the living room. Areas are guesses, for each of the two floors. */
const TOWNHOUSE_SIZES: readonly UnitSize<PremisesKind>[] = [
  { kind: 'town2', label: 'Townhouse, 2 bedrooms', short: '2 bed', windowWallM: 2 * BEDROOM_WIDTH_M + 3 * WALL_M, minM2: 40, idealM2: 50 },
  { kind: 'town3', label: 'Townhouse, 3 bedrooms', short: '3 bed', windowWallM: LIVING_WIDTH.twoBedM + BEDROOM_WIDTH_M + 3 * WALL_M, minM2: 55, idealM2: 65 },
];
/** All guesses. */
const SHOP_SIZES: readonly UnitSize<PremisesKind>[] = [{ kind: 'shop', label: 'Shop', short: 'Shop', windowWallM: 5, minM2: 40, idealM2: 100 }];
const OFFICE_SIZES: readonly UnitSize<PremisesKind>[] = [{ kind: 'office', label: 'Office', short: 'Office', windowWallM: 5, minM2: 50, idealM2: 150 }];
const PREMISES_SIZES = [...SHOP_SIZES, ...OFFICE_SIZES, ...TOWNHOUSE_SIZES];
export const premisesSize = (kind: PremisesKind) => PREMISES_SIZES.find((p) => p.kind === kind)!;

/** How a row of floor is shared out. */
export interface Program {
  sizes: readonly UnitSize[];
  maxDepthM: number;
  /** Front doors open off the corridor, or straight outside. */
  door: 'corridor' | 'outside';
  /** Added cost of a unit of this kind here, on top of how well its size fits. */
  kindCost?: (kind: string, a: number) => number;
}
export const PROGRAMS: Record<FloorUse, Program> = {
  apartments: { sizes: HOME_SIZES, maxDepthM: MAX_HOME_DEPTH_M, door: 'corridor' },
  shops: { sizes: SHOP_SIZES, maxDepthM: Infinity, door: 'outside' },
  offices: { sizes: OFFICE_SIZES, maxDepthM: Infinity, door: 'corridor' },
  townhouses: { sizes: TOWNHOUSE_SIZES, maxDepthM: MAX_HOME_DEPTH_M, door: 'outside' },
};

/** Why the bottom floors can't be townhouses, or null. */
export function townhouseProblem(lowestStoreys: number, tallestStoreys: number): string | null {
  if (lowestStoreys >= TOWNHOUSE_FLOORS && tallestStoreys > TOWNHOUSE_FLOORS) return null;
  return 'Townhouses take the bottom 2 floors, so every block needs 2 storeys, the tallest needs 3, and nothing can step back at floor 2.';
}

/** Guess. An entrance through the side of a building takes this much of the row of homes. */
export const LOBBY_M = 2.4;

/** Guesses, walls included. Widths run along the corridor. */
export const STAIR = { widthM: 2.8, depthM: 5.5 };
export const LIFT = { widthM: 2.5, depthM: 2.6 };
/** Guess. How far stairs and lifts rise above the roof: a door out onto it, or the lift's headroom. */
export const CORE_RISE_M = 2.7;
const GROSS_PER_HOME_M2 = 80;
const HOMES_PER_LIFT = 60;
/** From the height served and roughly how many homes share the lifts. */
export const liftsFor = (storeys: number, floorM2: number) => Math.min(4, Math.max(storeys <= 5 ? 1 : storeys <= 11 ? 2 : 3, Math.ceil((storeys * floorM2) / GROSS_PER_HOME_M2 / HOMES_PER_LIFT)));

/** Homes sharing one lift and stair core on a floor. The NSW Apartment Design Guide's most is 8, used as a guide: Victoria sets none. */
export const HOMES_PER_CORE = 8;
/** Guess: a middling home. Layouts are scored by floor area, so they gain nothing from fewer, bigger homes. */
export const TYPICAL_HOME_M2 = 75;
/** Clauses 57.03-9 and 58.07-4: the share of homes with air from two sides, and how far apart the openings are. */
export const CROSS_VENTILATION = { share: 0.4, minM: 5, maxM: 18 };

/** Homes grouped round a stair and lift with no corridor. How deep a wing can be: a stair, a landing and a home across it, up to as far as air crosses. */
export const STAIR_WING = { minM: DOUBLE_LOADED_M, maxM: CROSS_VENTILATION.maxM };

export const EGRESS = {
  /** From a home's door to a stair, or to where it can go two ways to two stairs. */
  doorM: 6,
  /** Between alternative stairs. */
  apartMinM: 9,
  apartMaxM: 45,
  /** Above this height to the top floor, every floor needs two stairs. */
  twoStairsAboveM: 25,
};
