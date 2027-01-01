import type { PolygonGeometry } from '../geo';
import { parcelAreaM2 } from './standardChecks';

/** The lot less the ground its buildings cover. Pass footprints after any trim, without courtyards and notches. */
export const openGroundM2 = (parcel: PolygonGeometry, footprintsM2: readonly number[]): number => Math.max(0, parcelAreaM2(parcel) - footprintsM2.reduce((sum, f) => sum + f, 0));
