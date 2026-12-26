import type { Position } from './geo';

/** What Vicmap maps on and around a lot, beyond its boundary. */
export interface Road {
  /** null when Vicmap has no name for it, as with most rear lanes. */
  name: string | null;
  line: Position[];
}
export interface Tree {
  at: Position;
  canopyRadiusM: number;
  heightM: number;
  /** The year of the aerial photo it was found in. */
  year: string | null;
}
export interface Contour {
  altitudeM: number;
  line: Position[];
}
export interface AddressPoint {
  at: Position;
  /** Upper case, as in 12 SMITH STREET KEW 3101. */
  label: string;
}
export type Loaded<T> = { state: 'ok'; items: T[] } | { state: 'failed'; message: string };

export interface SiteData {
  roads: Loaded<Road>;
  /** The road reserve, as polygon rings: outer ring first, then holes. */
  reserves: Loaded<Position[][]>;
  addresses: Loaded<AddressPoint>;
  trees: Loaded<Tree>;
  easements: Loaded<Position[]>;
  contours: Loaded<Contour>;
}

export type SiteLookup = { state: 'loading' } | { state: 'done'; data: SiteData };

export const itemsOf = <T>(layer: Loaded<T>): T[] => (layer.state === 'ok' ? layer.items : []);
