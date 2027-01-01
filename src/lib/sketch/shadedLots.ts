import { geometryBounds, type Bounds, type ParcelFeature, type PolygonGeometry, type Position } from '../geo';
import { localProjector } from './projection';
import { castShadow, lotAreaM2, sharedM2, type GroundAt, type Shadow, type ShadowPart } from './shadow';
import { sunDate, sunPosition, type SunDay } from './sun';

export const WINDOW_FROM_MIN = 9 * 60;
export const WINDOW_TO_MIN = 15 * 60;
const STEP_MIN = 15;
/** Below this a lot counts as unshaded: parcel lines are not exact enough to say more. */
const MIN_SHADED_M2 = 1;

export interface ShadedLot {
  pfi: string;
  geometry: PolygonGeometry;
  /** Which way the lot lies from the site, such as "South-east". */
  side: string;
  minutes: number;
  /** The largest share of the lot in shadow at one time, 0 to 1. */
  peakShare: number;
}

const SIDES = ['North', 'North-east', 'East', 'South-east', 'South', 'South-west', 'West', 'North-west'];

const middle = ([w, s, e, n]: Bounds): Position => [(w + e) / 2, (s + n) / 2];
const touches = (a: Bounds, b: Bounds) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

export function sideOf(site: PolygonGeometry, lot: PolygonGeometry): string {
  const [x, y] = localProjector(middle(geometryBounds(site))).project(middle(geometryBounds(lot)));
  return SIDES[(Math.round(Math.atan2(x, y) / (Math.PI / 4)) + 8) % 8];
}

/** Vicmap stacks strata and proposed lots on the same land. Keeps the largest of each stack and drops the site's own. */
export function separateLots(site: PolygonGeometry, lots: ParcelFeature[]): ParcelFeature[] {
  const kept = [{ geometry: site, bounds: geometryBounds(site), area: lotAreaM2(site) }];
  const out: ParcelFeature[] = [];
  const sized = lots.map((lot) => ({ lot, geometry: lot.geometry, bounds: geometryBounds(lot.geometry), area: lotAreaM2(lot.geometry) }));
  for (const s of sized.sort((a, b) => b.area - a.area)) {
    if (kept.some((k) => touches(k.bounds, s.bounds) && sharedM2(k.geometry, s.geometry) > Math.min(k.area, s.area) / 2)) continue;
    kept.push(s);
    out.push(s.lot);
  }
  return out;
}

/** The building's shadow every quarter hour from 9 am to 3 pm, each taken at the middle of its quarter hour. */
export function windowShadows(parts: ShadowPart[], day: SunDay, groundAt?: GroundAt): Shadow[] {
  const at = parts[0]?.rings[0]?.[0];
  if (!at) return [];
  const count = (WINDOW_TO_MIN - WINDOW_FROM_MIN) / STEP_MIN;
  return Array.from({ length: count }, (_, i) => castShadow(parts, sunPosition(sunDate(day, WINDOW_FROM_MIN + (i + 0.5) * STEP_MIN), at), groundAt)).filter((s) => s !== null);
}

const boundsOf = (s: Shadow): Bounds => geometryBounds({ type: 'Polygon', coordinates: s.pieces });

/** The area the shadow passes over, for finding the lots it could reach. */
export function reachOf(shadows: Shadow[]): Bounds | null {
  return shadows.length ? geometryBounds({ type: 'MultiPolygon', coordinates: shadows.map((s) => s.pieces) }) : null;
}

/** Lots the shadow falls on, longest first. */
export function shadedLots(site: PolygonGeometry, lots: ParcelFeature[], shadows: Shadow[]): ShadedLot[] {
  const cast = shadows.map((s) => ({ onLotM2: s.onLotM2, bounds: boundsOf(s) }));
  return lots
    .flatMap((lot): ShadedLot[] => {
      const bounds = geometryBounds(lot.geometry);
      const shaded = cast.filter((s) => touches(s.bounds, bounds)).map((s) => s.onLotM2(lot.geometry)).filter((m2) => m2 >= MIN_SHADED_M2);
      if (!shaded.length) return [];
      return [{ pfi: lot.properties.prop_pfi, geometry: lot.geometry, side: sideOf(site, lot.geometry), minutes: shaded.length * STEP_MIN, peakShare: Math.min(1, Math.max(...shaded) / lotAreaM2(lot.geometry)) }];
    })
    .sort((a, b) => b.minutes - a.minutes || b.peakShare - a.peakShare);
}

export function duration(minutes: number): string {
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return [h ? `${h} h` : '', m ? `${m} min` : ''].filter(Boolean).join(' ');
}
