import type { Position } from '../geo';

export type Metres = [number, number];

const EARTH_RADIUS_M = 6371008.8;
const M_PER_DEG = (Math.PI / 180) * EARTH_RADIUS_M;

export function localProjector(origin: Position) {
  const cosLat = Math.cos((origin[1] * Math.PI) / 180);
  const project = (p: Position): Metres => [(p[0] - origin[0]) * M_PER_DEG * cosLat, (p[1] - origin[1]) * M_PER_DEG];
  const unproject = (m: Metres): Position => [origin[0] + m[0] / (M_PER_DEG * cosLat), origin[1] + m[1] / M_PER_DEG];
  return { project, unproject };
}
