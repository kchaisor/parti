/**
 * Car parking and shared open space a lot needs, from the homes, shops and offices on it.
 * Figures only, in Parti's own words. Clauses 52.06, 57.03 and 58.03 were read from search excerpts of the scheme on 1 Jan 2027, because its site is blocked here.
 */
import type { BuildingKind } from './buildingTypes';
import { floorsIn } from './apartmentStats';
import type { FloorPlan } from './apartments';
import { baseZone, codeFor } from './standards';

/** From the Car Parking Requirement Maps. Vicmap doesn't publish them, so the person picks it. */
export const PARKING_CATEGORIES = [1, 2, 3, 4] as const;
export type ParkingCategory = (typeof PARKING_CATEGORIES)[number];
export const isParkingCategory = (v: unknown): v is ParkingCategory => (PARKING_CATEGORIES as readonly unknown[]).includes(v);

interface Rate {
  min: number;
  /** null: no upper limit. */
  max: number | null;
}
/** Clause 52.06-5, Table 1 (VC277, 18 Dec 2025). Spaces for each home, and for each 100 m² of shop or office. */
const RATES: Record<'home' | 'shop' | 'office', Record<ParkingCategory, Rate>> = {
  home: { 1: { min: 1.2, max: null }, 2: { min: 1, max: null }, 3: { min: 0, max: 2 }, 4: { min: 0, max: 2 } },
  shop: { 1: { min: 4, max: null }, 2: { min: 2, max: null }, 3: { min: 0, max: 2 }, 4: { min: 0, max: 1 } },
  office: { 1: { min: 3.5, max: null }, 2: { min: 0.45, max: null }, 3: { min: 0, max: 0.9 }, 4: { min: 0, max: 0.45 } },
};

/** Clause 52.06-9, Table 2, for spaces square to the lane between them. */
const BAY = { widthM: 2.6, lengthM: 4.9, laneM: 6.4 };
/** The least floor a car takes: its space and half the lane, with cars on both sides. Ramps, columns and the driveway come on top. */
export const CAR_M2 = BAY.widthM * (BAY.lengthM + BAY.laneM / 2);

/** The same in Clauses 57.03 and 58.03. */
export const SHARED_SPACE = { fromHomes: 10, outdoorM2: 30, extraFromHomes: 13, extraPerHomeM2: 2.5, extraMaxM2: 220 };

export interface LotBuilding {
  kind: BuildingKind;
  storeys: number;
  footprintM2: number;
  /** null when Parti has not laid out its homes. */
  floors: FloorPlan[] | null;
}

export interface Uses {
  homes: number;
  shopM2: number;
  officeM2: number;
}

/** null when the homes in some building aren't known, so no total would be right. */
export function usesOf(buildings: LotBuilding[]): Uses | null {
  const total: Uses = { homes: 0, shopM2: 0, officeM2: 0 };
  for (const { kind, floors } of buildings) {
    if (kind === 'house') {
      total.homes += 1;
      continue;
    }
    if (kind === 'townhouses' || !floors) return null;
    for (const f of floors) {
      const n = floorsIn(f);
      total.homes += n * f.homes.length;
      for (const p of f.premises) {
        const times = n / p.floors;
        if (p.kind === 'shop') total.shopM2 += times * p.areaM2;
        else if (p.kind === 'office') total.officeM2 += times * p.areaM2;
        else total.homes += times;
      }
    }
  }
  return total;
}

export interface Parking {
  min: number;
  max: number | null;
}

/** The clause rounds down. The nudge keeps 1.2 × 5 at 6. */
const roundDown = (v: number) => Math.floor(v + 1e-6);

export function parkingFor({ homes, shopM2, officeM2 }: Uses, category: ParkingCategory): Parking {
  const parts: [number, Rate][] = [
    [homes, RATES.home[category]],
    [shopM2 / 100, RATES.shop[category]],
    [officeM2 / 100, RATES.office[category]],
  ];
  const capped = RATES.home[category].max !== null;
  return { min: roundDown(parts.reduce((sum, [n, r]) => sum + n * r.min, 0)), max: capped ? roundDown(parts.reduce((sum, [n, r]) => sum + n * (r.max ?? 0), 0)) : null };
}

const cars = (n: number) => `${n} ${n === 1 ? 'car' : 'cars'}`;
export const parkingText = ({ min, max }: Parking) => (max === null ? `At least ${cars(min)}` : `None needed, ${cars(max)} at most`);

/** A Parking Overlay can set its own rates. */
export const hasParkingOverlay = (overlays: string[]) => overlays.some((o) => /^PO\d*$/.test(o));

export type SharedSpace =
  | { kind: 'needs'; clause: string; outdoorM2: number; extraM2: number }
  /** unknown: Parti has no figure to go by. */
  | { kind: 'unknown'; reason: string };

export function sharedSpaceFor(homes: number, buildings: LotBuilding[], zones: string[] | null, lotM2: number): SharedSpace {
  if (zones === null) return { kind: 'unknown', reason: 'Waiting for the zone.' };
  const bases = [...new Set(zones.map(baseZone))];
  if (bases.length !== 1) return { kind: 'unknown', reason: bases.length ? 'This lot is in more than one zone. Check by hand.' : 'No zone was returned for this lot. Check by hand.' };
  const codes = buildings.filter((b) => b.kind === 'apartments').map((b) => codeFor(b.kind, b.storeys, bases[0], lotM2)?.clause);
  const code = codes.find((c) => c === '57' || c === '58');
  if (!code) {
    return { kind: 'unknown', reason: codes.includes('55') ? 'Parti has no figure for apartments up to 3 storeys (Clause 55). Check by hand.' : `Parti has no code for these apartments in ${bases[0]}. Check by hand.` };
  }
  const s = SHARED_SPACE;
  return {
    kind: 'needs',
    clause: `${code}.03`,
    outdoorM2: homes >= s.fromHomes ? s.outdoorM2 : 0,
    extraM2: homes >= s.extraFromHomes ? Math.min(s.extraMaxM2, s.extraPerHomeM2 * homes) : 0,
  };
}

export interface Fit {
  parkingM2: number;
  /** Parking and the outdoor shared space together, all on open ground. */
  neededM2: number;
  openM2: number;
  /** Below zero when it can't all go on open ground. */
  leftM2: number;
  /** Whole levels the size of the buildings' footprint that the parking would fill. */
  levelsUnder: number;
}

export function fitOnLot(parking: Parking, shared: SharedSpace, openM2: number, footprintM2: number): Fit {
  const parkingM2 = parking.min * CAR_M2;
  const neededM2 = parkingM2 + (shared.kind === 'needs' ? shared.outdoorM2 : 0);
  return { parkingM2, neededM2, openM2, leftM2: openM2 - neededM2, levelsUnder: footprintM2 > 0 ? Math.ceil(parkingM2 / footprintM2 - 1e-9) : 0 };
}
