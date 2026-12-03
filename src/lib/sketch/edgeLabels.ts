import type { Position } from '../geo';
import { localProjector } from './projection';
import { MIN_EDGE_M } from './tolerances';

export interface EdgeLabel {
  position: Position;
  lengthM: number;
  bearingDeg: number;
  live: boolean;
  text: string;
}

export const formatEdgeM = (m: number) => `${m.toFixed(1)} m`;

export function uprightBearingDeg(dxEast: number, dyNorth: number): number {
  let deg = (Math.atan2(-dyNorth, dxEast) * 180) / Math.PI;
  if (deg > 90) deg -= 180;
  else if (deg <= -90) deg += 180;
  return deg === 0 ? 0 : deg;
}

export function edgeLabels(points: Position[], cursor: Position | null, closed: boolean): EdgeLabel[] {
  if (points.length === 0) return [];
  const { project } = localProjector(points[0]);
  const out: EdgeLabel[] = [];
  const add = (a: Position, b: Position, live: boolean) => {
    const [ax, ay] = project(a);
    const [bx, by] = project(b);
    const lengthM = Math.hypot(bx - ax, by - ay);
    if (lengthM < MIN_EDGE_M) return;
    out.push({
      position: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
      lengthM,
      bearingDeg: uprightBearingDeg(bx - ax, by - ay),
      live,
      text: formatEdgeM(lengthM),
    });
  };
  for (let i = 0; i + 1 < points.length; i++) add(points[i], points[i + 1], false);
  if (closed) {
    if (points.length > 2) add(points[points.length - 1], points[0], false);
  } else if (cursor) {
    add(points[points.length - 1], cursor, true);
  }
  return out;
}
