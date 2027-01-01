import type { Position } from '../geo';
import { HOME_SIZES, PROGRAMS, type HomeKind } from './apartmentRules';
import type { Split } from './blocks';
import { findBuildingType } from './buildingTypes';
import type { UseRule } from './floors';
import { GROUND_KINDS, TREE_SIZES, type GroundArea, type Grounds, type PlantedTree } from './grounds';
import type { CorePin, CoreTurn, Layout } from './layout';
import { validFloorHeight, validStoreys, type Suggestions } from './mass';
import type { Opening } from './openings';
import { ROOF_FORMS, validPitch, type RoofRule } from './roofs';
import { buildingsOf, type Building, type SavedDesign, type Snap } from './state';
import type { StepBack } from './stepBacks';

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

const isPositive: Check = (v) => Number.isFinite(v) && (v as number) > 0;
const isWhole = (least: number): Check => (v) => Number.isInteger(v) && (v as number) >= least;
const isText: Check = (v) => typeof v === 'string';
const listOf = (check: Check): Check => (v) => Array.isArray(v) && v.every(check);
const perHome = (check: Check): Check => matches<Partial<Record<HomeKind, number>>>(Object.fromEntries(HOME_SIZES.map((h) => [h.kind, optional(check)])) as Checks<Record<HomeKind, number>>);

const BUILDING: Checks<Building> = {
  buildingType: (v) => typeof v === 'string' && !!findBuildingType(v),
  mode: oneOf('polyline', 'line', 'freehand', 'form'),
  ring: isLine(3),
  suggestions: matches<Suggestions>({
    storeys: isStoreys,
    floorHeightM: (v) => validFloorHeight(v as number),
    ownHeights: optional((v) => isObject(v) && Object.entries(v).every(([floor, m]) => isWhole(1)(Number(floor)) && isPositive(m))),
    trim: isBoolean,
    drawn: optional(isBoolean),
    edited: matches<Suggestions['edited']>({ storeys: isBoolean, floorHeightM: isBoolean }),
  }),
  confirmed: oneOf(true),
  snap: optional(matches<Snap>({ original: isLine(3), kind: oneOf('rectangle', 'squared', 'turned'), lined: optional(oneOf(true)) })),
  split: optional(isSplitTree),
  stepped: optional(oneOf(true)),
  entrances: optional(isLine(1)),
  uses: optional(listOf(matches<UseRule>({ floor: isWhole(1), block: optional(isText), use: oneOf(...Object.keys(PROGRAMS)) }))),
  steps: optional(listOf(matches<StepBack>({ from: isWhole(2), depthM: isPositive, facingDeg: optional((v) => Number.isFinite(v)) }))),
  roofs: optional(listOf(matches<RoofRule>({ block: optional(isText), form: oneOf(...ROOF_FORMS), pitchDeg: (v) => validPitch(v as number), facingDeg: optional((v) => Number.isFinite(v)) }))),
  openings: optional(listOf(matches<Opening>({ ring: isLine(4, 4), open: optional(listOf(oneOf(0, 1, 2, 3))) }))),
  layout: optional(
    matches<Layout>({
      access: optional(oneOf('stairs')),
      cores: optional(listOf(matches<CorePin>({ at: isPosition, lift: isBoolean, to: optional(isWhole(1)), turn: optional(matches<CoreTurn>({ liftDeg: (v) => Number.isFinite(v), along: optional(isBoolean) })) }))),
      corridors: optional(isLine(1)),
      kept: optional(listOf(isLine(2, 2))),
      mix: optional(perHome((v) => Number.isFinite(v) && (v as number) >= 0)),
      minM2: optional(perHome(isPositive)),
    }),
  ),
};

const isDesign = matches<SavedDesign>({
  ...BUILDING,
  kind: oneOf('closed'),
  others: optional(listOf(matches<Building>(BUILDING))),
  slot: optional(isWhole(0)),
  option: optional(isText),
  grounds: optional(
    matches<Grounds>({
      trees: optional(listOf(matches<PlantedTree>({ at: isPosition, size: oneOf(...Object.keys(TREE_SIZES)) }))),
      areas: optional(listOf(matches<GroundArea>({ kind: oneOf(...Object.keys(GROUND_KINDS)), ring: isLine(3) }))),
    }),
  ),
});

/** A design read back from the device, or null if this version of Parti can't make sense of it. */
export const readDesign = (v: unknown): SavedDesign | null => (isDesign(v) ? (v as SavedDesign) : null);

/** How a building was drawn, not what it is. */
const ASIDE: ReadonlySet<string> = new Set(['mode', 'snap', 'confirmed', 'edited', 'drawn'] satisfies (keyof Building | keyof Suggestions)[]);

function plain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plain);
  if (!isObject(v)) return v;
  return Object.fromEntries(Object.keys(v).filter((k) => !ASIDE.has(k)).sort().map((k) => [k, plain(v[k])]));
}

/** Text that is the same for two designs that would look and count the same, whichever building is being worked on. */
export const designKey = (d: SavedDesign): string => JSON.stringify(plain([buildingsOf(d), d.grounds ?? null]));
