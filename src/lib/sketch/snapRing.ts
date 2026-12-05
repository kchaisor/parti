import type { Position } from '../geo';
import { ringEdgeLengthM } from './edgeLabels';
import { localProjector } from './projection';
import { MIN_EDGE_M, RECTANGLE_ANGLE_EPSILON_DEG, RECTANGLE_SIDE_EPSILON_FRACTION } from './tolerances';

export const tenthOfMetre = (m: number) => Number(m.toFixed(1));

export function snapRingToStoredLengths(ring: Position[], widthM: number, lengthM: number): Position[] {
  if (ring.length !== 4) return ring;
  const { project, unproject } = localProjector(ring[0]);
  const m = ring.map(project);
  const centre = [0, 1].map((k) => m.reduce((sum, p) => sum + p[k], 0) / 4);
  const run = Math.hypot(m[1][0] - m[0][0], m[1][1] - m[0][1]);
  if (run < MIN_EDGE_M) return ring;
  const ux = (m[1][0] - m[0][0]) / run;
  const uy = (m[1][1] - m[0][1]) / run;
  const side = (m[3][0] - m[0][0]) * -uy + (m[3][1] - m[0][1]) * ux < 0 ? -1 : 1;
  const vx = -uy * side;
  const vy = ux * side;
  const origin = unproject([centre[0] - (widthM * ux + lengthM * vx) / 2, centre[1] - (widthM * uy + lengthM * vy) / 2]);
  const local = localProjector(origin);
  const corner = (a: number, b: number) => local.unproject([a * widthM * ux + b * lengthM * vx, a * widthM * uy + b * lengthM * vy]);
  return [origin, corner(1, 0), corner(1, 1), corner(0, 1)];
}

function isRectangle(ring: Position[]): boolean {
  const { project } = localProjector(ring[0]);
  const m = ring.map(project);
  const edges = m.map((p, i) => [m[(i + 1) % 4][0] - p[0], m[(i + 1) % 4][1] - p[1]]);
  const len = edges.map(([x, y]) => Math.hypot(x, y));
  if (len.some((l) => l < MIN_EDGE_M)) return false;
  const sides = len[0] > 0 && Math.abs(len[0] - len[2]) <= RECTANGLE_SIDE_EPSILON_FRACTION * len[0] && Math.abs(len[1] - len[3]) <= RECTANGLE_SIDE_EPSILON_FRACTION * len[1];
  const maxCos = Math.sin((RECTANGLE_ANGLE_EPSILON_DEG * Math.PI) / 180);
  const square = edges.every((e, i) => Math.abs(e[0] * edges[(i + 1) % 4][0] + e[1] * edges[(i + 1) % 4][1]) / (len[i] * len[(i + 1) % 4]) <= maxCos);
  return sides && square;
}

export function snapRingToOwnTenths(ring: Position[]): Position[] {
  if (ring.length !== 4 || !isRectangle(ring)) return ring;
  return snapRingToStoredLengths(ring, tenthOfMetre(ringEdgeLengthM(ring, 0)), tenthOfMetre(ringEdgeLengthM(ring, 1)));
}
