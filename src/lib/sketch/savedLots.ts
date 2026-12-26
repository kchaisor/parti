import type { PolygonGeometry, Position } from '../geo';
import { isPosition } from './savedBuilding';
import type { SavedDesign } from './state';

/** Designs are kept as they were read, so one this version can't open is never thrown away. */
export interface SavedOption {
  id: string;
  name: string;
  design: unknown;
}

export interface SavedLot {
  pfi: string;
  geometry: PolygonGeometry;
  /** Where the lot was clicked, for looking up its zone again. */
  at: Position;
  address?: string;
  /** When it last changed, in milliseconds. */
  savedAt: number;
  /** The buildings being worked on. */
  current?: unknown;
  options: SavedOption[];
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

const LOT_KEY = 'parti.lot.';
const OPEN_KEY = 'parti.open';
export const isPartiKey = (key: string | null) => key === null || key.startsWith('parti.');

const isOption = (v: unknown): v is SavedOption => {
  const o = v as SavedOption | null;
  return typeof o?.id === 'string' && typeof o.name === 'string' && 'design' in o;
};

function parseLot(text: string | null): SavedLot | null {
  if (!text) return null;
  try {
    const lot = JSON.parse(text) as SavedLot | null;
    const shaped = lot?.geometry?.type === 'Polygon' || lot?.geometry?.type === 'MultiPolygon';
    return lot && shaped && Array.isArray(lot.geometry.coordinates) && typeof lot.pfi === 'string' && isPosition(lot.at) && Number.isFinite(lot.savedAt) && Array.isArray(lot.options) && lot.options.every(isOption) ? lot : null;
  } catch {
    return null;
  }
}

export const readLot = (store: Store, pfi: string) => parseLot(store.getItem(LOT_KEY + pfi));
export const writeLot = (store: Store, lot: SavedLot) => store.setItem(LOT_KEY + lot.pfi, JSON.stringify(lot));
export const removeLot = (store: Store, pfi: string) => store.removeItem(LOT_KEY + pfi);

/** Newest first. `unreadable` counts lots that are there but damaged. */
export function allLots(store: Store): { lots: SavedLot[]; unreadable: number } {
  const keys = Array.from({ length: store.length }, (_, i) => store.key(i)).filter((k): k is string => !!k?.startsWith(LOT_KEY));
  const read = keys.map((k) => parseLot(store.getItem(k)));
  const lots = read.filter((l): l is SavedLot => l !== null).sort((a, b) => b.savedAt - a.savedAt);
  return { lots, unreadable: read.length - lots.length };
}

/** The lot that was open when the page was last used. */
export const readOpen = (store: Store) => store.getItem(OPEN_KEY);
export const writeOpen = (store: Store, pfi: string | null) => (pfi === null ? store.removeItem(OPEN_KEY) : store.setItem(OPEN_KEY, pfi));

/** 'Option A', then the next letter nobody has used. */
export function nextName(options: Pick<SavedOption, 'name'>[]): string {
  const used = new Set(options.map((o) => o.name));
  for (let i = 0; ; i++) {
    const name = `Option ${i < 26 ? String.fromCharCode(65 + i) : i + 1}`;
    if (!used.has(name)) return name;
  }
}

export const withOption = (lot: SavedLot, id: string, design: SavedDesign): SavedLot =>
  lot.options.some((o) => o.id === id)
    ? { ...lot, options: lot.options.map((o) => (o.id === id ? { ...o, design } : o)) }
    : { ...lot, options: [...lot.options, { id, name: nextName(lot.options), design }] };
