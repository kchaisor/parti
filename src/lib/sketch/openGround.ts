import type { PolygonGeometry } from '../geo';
import { parcelAreaM2 } from './standardChecks';

/** The lot less the ground each building covers. Footprints leave out courtyards and notches, and respect Trim. */
export const openGroundM2 = (parcel: PolygonGeometry, footprintsM2: number[]): number => Math.max(0, parcelAreaM2(parcel) - footprintsM2.reduce((sum, m2) => sum + m2, 0));
