/**
 * Kelvin's rules table: statewide figures from the Victoria Planning Provisions, read 25 Dec 2026 (scheme as updated by VC330, 15 Dec 2026).
 * Figures only, in Parti's own words. A council's zone schedule or an overlay can change most of them.
 */
import { VPP_ORDINANCE_URL } from '../planningLinks';
import type { BuildingKind } from './buildingTypes';

export type ClauseId = '54' | '55' | '57' | '58';

export interface Code {
  clause: ClauseId;
  name: string;
  /** The amendment that last changed the clause. */
  version: string;
}

const CODES: Record<ClauseId, Code> = {
  '54': { clause: '54', name: 'Clause 54, Single Home Code', version: 'VC306, 15 Oct 2026' },
  '55': { clause: '55', name: 'Clause 55, Townhouse and Low-Rise Code', version: 'VC315, 24 Sep 2026' },
  '57': { clause: '57', name: 'Clause 57, Mid-Rise Code', version: 'VC315, 24 Sep 2026' },
  '58': { clause: '58', name: 'Clause 58, apartment standards (BADS)', version: 'VC300, 16 Apr 2026' },
};
/** Larger lots usually need no planning permit. The Building Regulations have followed Clause 54 since 27 Oct 2026. */
const HOUSE_ON_LARGER_LOT: Code = { clause: '54', name: 'Building Regulations Part 5, using the Clause 54 figures', version: 'Regulations version 032, 27 Oct 2026' };

export const HOUSE_PERMIT_LOT_M2 = 300;
export const LARGE_SITE_M2 = 1000;

export const clauseUrl = (clause: string) => `${VPP_ORDINANCE_URL}/${clause}`;

const RESIDENTIAL = ['NRZ', 'GRZ', 'RGZ', 'HCTZ', 'MUZ', 'TZ'] as const;
type ResidentialZone = (typeof RESIDENTIAL)[number];
const MID_RISE: readonly string[] = ['RGZ', 'HCTZ', 'MUZ', 'TZ'];
const APARTMENT_ONLY: readonly string[] = ['C1Z', 'C3Z', 'SUZ', 'CDZ', 'CCZ', 'DZ', 'PDZ', 'ACZ'];

/** GRZ1 → GRZ, C1Z → C1Z. */
export const baseZone = (code: string) => code.replace(/^(.*Z)\d+$/, '$1');
export const isResidential = (zone: string): zone is ResidentialZone => (RESIDENTIAL as readonly string[]).includes(zone);

export function codeFor(kind: BuildingKind, storeys: number, zone: string, lotM2: number): Code | null {
  if (kind === 'house') return isResidential(zone) ? (lotM2 < HOUSE_PERMIT_LOT_M2 ? CODES['54'] : HOUSE_ON_LARGER_LOT) : null;
  if (kind === 'apartments' && APARTMENT_ONLY.includes(zone)) return CODES['58'];
  if (!isResidential(zone)) return null;
  if (storeys <= 3) return CODES['55'];
  if (storeys <= 6) return MID_RISE.includes(zone) ? CODES['57'] : null;
  return kind === 'apartments' ? CODES['58'] : null;
}

export interface HeightLimit {
  /** Up to here the building fits whatever the schedule. */
  m: number;
  storeys: number | null;
  /** Above m and up to here it depends on the zone's schedule. */
  maxM?: number;
  maxStoreys?: number;
  /** Worded as "should", so going over is a question for the council. */
  advisory?: boolean;
  clause: string;
}

/** null: no statewide figure. */
export function heightLimit(zone: string, code: Code | null, lotM2: number): HeightLimit | null {
  const large = lotM2 >= LARGE_SITE_M2;
  switch (zone) {
    case 'NRZ':
      return { m: 9, storeys: 2, clause: '32.09' };
    case 'GRZ':
      return { m: 11, storeys: 3, clause: '32.08' };
    case 'HCTZ':
      return { m: 11, storeys: 3, maxM: large ? 21.5 : 13.5, maxStoreys: large ? 6 : 4, clause: '32.10' };
    case 'RGZ':
      return { m: 13.5, storeys: null, advisory: true, clause: '32.07' };
    case 'MUZ':
    case 'TZ':
      return code?.clause === '54' || code?.clause === '55' ? { m: 9, storeys: null, clause: `${code.clause}.02` } : null;
    default:
      return null;
  }
}
/** Sloping land generally allows this much more. */
export const SLOPE_ALLOWANCE_M = 1;

export function maxCoverage(zone: string, code: Code): number | null {
  if (code.clause === '58') return null;
  if (code.clause === '57') return 0.7;
  if (zone === 'NRZ' || zone === 'TZ') return 0.6;
  return zone === 'GRZ' ? 0.65 : 0.7;
}

export interface SideSetback {
  /** Metres from a side or rear boundary for a wall this high. */
  needM: (heightM: number, south: boolean) => number;
}

const byFormula: SideSetback = {
  needM: (h) => 1 + 0.3 * Math.max(0, Math.min(h, 6.9) - 3.6) + Math.max(0, h - 6.9),
};
const flatLowRise: SideSetback = { needM: (h, south) => (south ? (h > 11 ? 9 : 6) : h > 11 ? 4.5 : 3) };
const flatMidRise: SideSetback = { needM: (h, south) => (south ? (h > 13.5 ? 12 : 6) : 4.5) };

/** The building must meet one of these on every side and rear boundary. */
export const SIDE_SETBACKS: Record<ClauseId, readonly SideSetback[]> = { '54': [byFormula], '55': [byFormula, flatLowRise], '57': [flatMidRise], '58': [] };

/** A boundary counts as south when it faces within this many degrees of true south. */
export const SOUTH_WITHIN_DEG = 30;

export const BOUNDARY_WALL = { withinM: 0.2, maxHeightM: 3.6, freeLengthM: 10, extraShare: 0.25 };

/** Clauses 54 and 55 follow the neighbours' front walls, and never ask for more than 6 m. */
export const STREET_MATCH_NEIGHBOUR_MAX_M = 6;
export const MID_RISE_STREET = { frontM: 4.5, sideStreetM: 3 };

/** Clause 57 only: between buildings on the lot where a main window or balcony looks across. */
export const MID_RISE_BUILDING_GAP_M = 9;

/** Smallest living rooms: studio or 1 bedroom, then 2 or more. Same in Clauses 55, 57 and 58. */
export const LIVING_WIDTH = { oneBedM: 3.3, twoBedM: 3.6 };
/** How deep a room with windows on one side can be. */
export const ROOM_DEPTH = { timesCeiling: 2.5, openPlanM: 9, openPlanCeilingM: 2.7 };
export const ROOM_CLAUSE: Record<ClauseId, string | null> = { '54': null, '55': '55.03', '57': '57.03', '58': '58.07' };
