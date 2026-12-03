import type { Position } from '../geo';
import { localProjector, type Metres } from './projection';
import { MIN_EDGE_M } from './tolerances';

export const EDGE_LABEL_TEXT_PX = 12;
export const EDGE_LABEL_CHAR_EM = 0.6;
export const EDGE_LABEL_MIN_EDGE_MARGIN_PX = 16;
export const EDGE_LABEL_OFFSET_EM = 0.9;

export interface EdgeLabel {
  position: Position;
  from: Position;
  to: Position;
  outward: Metres;
  below: boolean;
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

export type ScreenProjector = (p: Position) => { x: number; y: number };

export const labelWidthPx = (text: string) => text.length * EDGE_LABEL_CHAR_EM * EDGE_LABEL_TEXT_PX;

export function fitsOnScreen(label: EdgeLabel, project: ScreenProjector): boolean {
  const a = project(label.from);
  const b = project(label.to);
  return Math.hypot(b.x - a.x, b.y - a.y) >= labelWidthPx(label.text) + EDGE_LABEL_MIN_EDGE_MARGIN_PX;
}

export const visibleEdgeLabels = (labels: EdgeLabel[], project: ScreenProjector) => labels.filter((l) => fitsOnScreen(l, project));

function signedAreaM2(m: Metres[]): number {
  let sum = 0;
  for (let i = 0; i < m.length; i++) {
    const [x1, y1] = m[i];
    const [x2, y2] = m[(i + 1) % m.length];
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

export function edgeLabels(points: Position[], cursor: Position | null, closed: boolean): EdgeLabel[] {
  if (points.length === 0) return [];
  const { project } = localProjector(points[0]);
  const out: EdgeLabel[] = [];
  const ringCw = closed && points.length > 2 && signedAreaM2(points.map(project)) < 0;
  const add = (a: Position, b: Position, live: boolean) => {
    const [ax, ay] = project(a);
    const [bx, by] = project(b);
    const lengthM = Math.hypot(bx - ax, by - ay);
    if (lengthM < MIN_EDGE_M) return;
    const dx = bx - ax;
    const dy = by - ay;
    const leftOfTravel = !closed || ringCw;
    const sign = leftOfTravel ? 1 : -1;
    const outward: Metres = [(-dy / lengthM) * sign, (dx / lengthM) * sign];
    const bearingDeg = uprightBearingDeg(dx, dy);
    const rad = (bearingDeg * Math.PI) / 180;
    const outwardAlongTextUp = outward[0] * Math.sin(rad) + outward[1] * Math.cos(rad);
    out.push({
      position: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
      from: a,
      to: b,
      outward,
      below: outwardAlongTextUp < 0,
      lengthM,
      bearingDeg,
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
