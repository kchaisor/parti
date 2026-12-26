import type { Position } from '../geo';
import { PROGRAMS, type GroundUse } from './apartmentRules';
import type { Split } from './blocks';
import { findBuildingType } from './buildingTypes';
import { validFloorHeight, validStoreys, type Suggestions } from './mass';
import type { SketchState, Snap } from './state';

type Closed = Extract<SketchState, { kind: 'closed' }>;
/** What someone is doing to the building, as opposed to the building. */
type Passing = 'selectedEdge' | 'selectedVertex' | 'changingType' | 'pull' | 'selectedBlock' | 'splitting';

/** A building as it is kept: in undo history, on the device and as an option. */
export type SavedBuilding = Omit<Closed, Passing>;

export function buildingOnly(s: Closed): SavedBuilding {
  const { selectedEdge: _edge, selectedVertex: _vertex, changingType: _open, pull: _pull, selectedBlock: _block, splitting: _splitting, ...rest } = s;
  return rest;
}

type Check = (v: unknown) => boolean;
/** One check for every field, so adding a field to a building won't compile until this file says how to read it back. */
type Checks<T> = { [K in keyof Required<T>]: Check };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const matches = <T>(checks: Checks<T>): Check => (v) => isObject(v) && (Object.keys(checks) as (keyof T & string)[]).every((k) => checks[k](v[k]));
const optional = (check: Check): Check => (v) => v === undefined || check(v);
const oneOf = (...all: unknown[]): Check => (v) => all.includes(v);
const isBoolean: Check = (v) => typeof v === 'boolean';
const isStoreys: Check = (v) => validStoreys(v as number);

export const isPosition = (v: unknown): v is Position => Array.isArray(v) && v.length === 2 && v.every((n) => Number.isFinite(n));
const isLine = (least: number, most = Infinity): Check => (v) => Array.isArray(v) && v.length >= least && v.length <= most && v.every(isPosition);

const isSplitTree: Check = (v) =>
  isObject(v) && ('cut' in v ? isLine(2, 2)(v.cut) && isSplitTree(v.left) && isSplitTree(v.right) : matches<Extract<Split, { storeys: number }>>({ storeys: isStoreys })(v));

const isBuilding = matches<SavedBuilding>({
  kind: oneOf('closed'),
  buildingType: (v) => typeof v === 'string' && !!findBuildingType(v),
  mode: oneOf('polyline', 'freehand', 'form'),
  ring: isLine(3),
  suggestions: matches<Suggestions>({
    storeys: isStoreys,
    floorHeightM: (v) => validFloorHeight(v as number),
    trim: isBoolean,
    drawn: optional(isBoolean),
    edited: matches<Suggestions['edited']>({ storeys: isBoolean, floorHeightM: isBoolean }),
  }),
  confirmed: oneOf(true),
  snap: optional(matches<Snap>({ original: isLine(3), kind: oneOf('rectangle', 'squared') })),
  split: optional(isSplitTree),
  entrances: optional(isLine(1)),
  groundUse: optional(oneOf(...(Object.keys(PROGRAMS) as GroundUse[]))),
  option: optional((v) => typeof v === 'string'),
});

/** A building read back from the device, or null if this version of Parti can't make sense of it. */
export const readBuilding = (v: unknown): SavedBuilding | null => (isBuilding(v) ? (v as SavedBuilding) : null);

/** How a building was drawn, not what it is. */
const ASIDE: ReadonlySet<string> = new Set(['option', 'mode', 'snap', 'confirmed', 'edited', 'drawn'] satisfies (keyof SavedBuilding | keyof Suggestions)[]);

function plain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plain);
  if (!isObject(v)) return v;
  return Object.fromEntries(Object.keys(v).filter((k) => !ASIDE.has(k)).sort().map((k) => [k, plain(v[k])]));
}

/** Text that is the same for two buildings that would look and count the same. */
export const buildingKey = (b: SavedBuilding): string => JSON.stringify(plain(b));
