import type { Position } from '../geo';
import { localProjector } from './projection';
import { MIN_EDGE_M } from './tolerances';

export const EDGE_LABEL_TEXT_PX = 12;
export const EDGE_LABEL_CHAR_EM = 0.6;
export const EDGE_LABEL_MIN_EDGE_MARGIN_PX = 16;
export const EDGE_LABEL_STROKE_PX = 3;
export const EDGE_LABEL_GAP_PX = 6;
export const EDGE_LABEL_HALO_PX = 2;
export const EDGE_LABEL_SCREEN_OFFSET_PX = EDGE_LABEL_STROKE_PX / 2 + EDGE_LABEL_GAP_PX + EDGE_LABEL_HALO_PX + EDGE_LABEL_TEXT_PX / 2;

export interface EdgeLabel {
  position: Position;
  from: Position;
  to: Position;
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

interface ScreenPoint {
  x: number;
  y: number;
}

function signedAreaPx(p: ScreenPoint[]): number {
  let sum = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

export type ScreenUnprojector = (p: ScreenPoint) => Position;

export function placeEdgeLabels(labels: EdgeLabel[], ring: Position[] | null, project: ScreenProjector, unproject: ScreenUnprojector): EdgeLabel[] {
  const leftIsOutward = ring === null || ring.length < 3 || signedAreaPx(ring.map(project)) >= 0;
  const sign = leftIsOutward ? 1 : -1;
  const out: EdgeLabel[] = [];
  for (const l of visibleEdgeLabels(labels, project)) {
    const a = project(l.from);
    const b = project(l.to);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const nx = ((b.y - a.y) / len) * sign;
    const ny = (-(b.x - a.x) / len) * sign;
    const x = (a.x + b.x) / 2 + nx * EDGE_LABEL_SCREEN_OFFSET_PX;
    const y = (a.y + b.y) / 2 + ny * EDGE_LABEL_SCREEN_OFFSET_PX;
    out.push({ ...l, position: unproject({ x, y }) });
  }
  return out;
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
    const dx = bx - ax;
    const dy = by - ay;
    const bearingDeg = uprightBearingDeg(dx, dy);
    out.push({
      position: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
      from: a,
      to: b,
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
