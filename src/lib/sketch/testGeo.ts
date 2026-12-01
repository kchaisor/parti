import type { PolygonGeometry, Position } from '../geo';
import { localProjector, type Metres } from './projection';

export const ORIGIN: Position = [144.98, -37.8];
const { unproject } = localProjector(ORIGIN);

export const at = (x: number, y: number): Position => unproject([x, y]);
export const ringAt = (pts: Metres[]): Position[] => pts.map(([x, y]) => at(x, y));

export function parcelRect(x0: number, y0: number, x1: number, y1: number): PolygonGeometry {
  const ring = ringAt([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]);
  return { type: 'Polygon', coordinates: [ring] };
}
