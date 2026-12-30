import type { Position } from '../geo';
import { HOME_SIZES, type HomeKind, type HomeSize } from './apartmentRules';

/** Which way round a core stands. Its doors stay on the corridor whichever it is. */
export interface CoreTurn {
  /** Compass direction from the stair to its lifts, in degrees. */
  liftDeg: number;
  /** The stair runs along the corridor instead of away from it. */
  along?: boolean;
}

/** A stair, with the lifts beside it if `lift`. `at` is its middle. */
export interface CorePin {
  at: Position;
  lift: boolean;
  /** The highest floor it reaches. Left out, it goes as high as the building does there. */
  to?: number;
  /** Set once the person has turned it. */
  turn?: CoreTurn;
}

/** A home held as it is: a point inside each end of it, half way out from the corridor. */
export type KeptHome = [Position, Position];

/** What the person has decided about an apartment layout. Parti works out whatever is left out. */
export interface Layout {
  /** 'stairs': homes grouped round each stair and lift, with no corridor. Left out, homes open off a corridor. */
  access?: 'stairs';
  /** Every stair and lift core. Each snaps to the nearest place it fits. */
  cores?: CorePin[];
  /** A point on each corridor that was moved. */
  corridors?: Position[];
  /** Homes locked, merged or resized by hand. They hold on every floor that has room for them. */
  kept?: KeptHome[];
  /** Wanted share of the apartments, in per cent. */
  mix?: Partial<Record<HomeKind, number>>;
  /** Smallest size of each kind. */
  minM2?: Partial<Record<HomeKind, number>>;
}

export const MIN_HOME_M2 = 20;
export const MAX_MIN_HOME_M2 = 200;
export const validShare = (n: number) => Number.isFinite(n) && n >= 0 && n <= 100;
export const validMinM2 = (n: number) => Number.isFinite(n) && n >= MIN_HOME_M2 && n <= MAX_MIN_HOME_M2;

/** Home sizes with the person's own smallest areas. The size aimed for moves with the smallest. */
export const sizesFor = ({ minM2 }: Layout): readonly HomeSize[] =>
  minM2 ? HOME_SIZES.map((h) => (minM2[h.kind] === undefined ? h : { ...h, minM2: minM2[h.kind]!, idealM2: (h.idealM2 / h.minM2) * minM2[h.kind]! })) : HOME_SIZES;

export type Targets = Partial<Record<HomeKind, number>>;

/** Wanted shares as fractions. Scaled when they come to more than 100%, or when every kind has one and they come to less. */
export function targetsOf({ mix }: Layout): { targets: Targets; total: number; scaled: boolean } | null {
  const given = HOME_SIZES.flatMap(({ kind }) => (mix?.[kind] === undefined ? [] : [[kind, mix[kind]!] as const]));
  const total = given.reduce((sum, [, n]) => sum + n, 0);
  const all = given.length === HOME_SIZES.length;
  if (!given.length || (all && total === 0)) return null;
  const scaled = total > 100 || (all && total !== 100);
  return { targets: Object.fromEntries(given.map(([kind, n]) => [kind, n / (scaled ? total : 100)])), total, scaled };
}

/** Drops empty parts, so an untouched layout is no layout. */
export function tidyLayout(layout: Layout): Layout | undefined {
  const filled = (o: object | undefined) => o && Object.values(o).some((v) => v !== undefined);
  const next: Layout = {
    ...(layout.access ? { access: layout.access } : {}),
    ...(layout.cores?.length ? { cores: layout.cores } : {}),
    ...(layout.corridors?.length ? { corridors: layout.corridors } : {}),
    ...(layout.kept?.length ? { kept: layout.kept } : {}),
    ...(filled(layout.mix) ? { mix: layout.mix } : {}),
    ...(filled(layout.minM2) ? { minM2: layout.minM2 } : {}),
  };
  return Object.keys(next).length ? next : undefined;
}
