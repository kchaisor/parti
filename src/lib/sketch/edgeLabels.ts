import type { PolygonGeometry, Position } from '../geo';
import { insideRing } from './clip';
import { pointSegmentDistance } from './measure';
import { localProjector } from './projection';
import { outersOf } from './pushPull';
import { signedAreaPx } from './edgeScreen';
import { EDGE_LABEL_FLIP_DISTANCE_M, MIN_EDGE_M } from './tolerances';

export const EDGE_LABEL_TEXT_PX = 12;
export const EDGE_LABEL_CHAR_EM = 0.6;
export const EDGE_LABEL_MIN_EDGE_MARGIN_PX = 16;
export const EDGE_LABEL_STROKE_PX = 3;
export const EDGE_LABEL_GAP_PX = 6;
export const EDGE_LABEL_HALO_PX = 2;
export const EDGE_LABEL_SCREEN_OFFSET_PX = EDGE_LABEL_STROKE_PX / 2 + EDGE_LABEL_GAP_PX + EDGE_LABEL_HALO_PX + EDGE_LABEL_TEXT_PX / 2;
export const EDGE_LABEL_INWARD_OFFSET_PX = 0.9 * EDGE_LABEL_TEXT_PX;
export const EDGE_LABEL_SELECTED_EXTRA_OFFSET_PX = 0.9 * EDGE_LABEL_TEXT_PX;
export const EDGE_LABEL_CLEARANCE_PX = 4;

export interface EdgeLabel {
  position: Position;
  from: Position;
  to: Position;
  lengthM: number;
  bearingDeg: number;
  live: boolean;
  text: string;
  flipped?: boolean;
  edge?: number;
  selected?: boolean;
}

export const formatEdgeM = (m: number) => `${m.toFixed(1)} m`;

export function ringEdgeLengthM(ring: Position[], i: number): number {
  const { project } = localProjector(ring[0]);
  const [ax, ay] = project(ring[i]);
  const [bx, by] = project(ring[(i + 1) % ring.length]);
  return Math.hypot(bx - ax, by - ay);
}

export function formatDeltaM(m: number): string {
  const tenths = Math.round(Math.abs(m) * 10) / 10;
  return `${m < 0 && tenths > 0 ? '\u2212' : '+'}${tenths.toFixed(1)} m`;
}

export function formatHingeAngle(deg: number): string {
  const whole = Math.round(Math.abs(deg));
  return `${deg < 0 && whole > 0 ? '\u2212' : ''}${whole}\u00B0`;
}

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

type ScreenPoint = { x: number; y: number };

export type ScreenUnprojector = (p: ScreenPoint) => Position;

function clearOfBoundary(at: Position, parcel: PolygonGeometry, project: (p: Position) => [number, number]): boolean {
  const p = project(at);
  const outers = outersOf(parcel, project);
  if (!outers.some((outer) => insideRing(p, outer))) return false;
  return outers.every((outer) => outer.every((a, i) => pointSegmentDistance(p, [a, outer[(i + 1) % outer.length]]) >= EDGE_LABEL_FLIP_DISTANCE_M));
}

export function placeEdgeLabels(
  labels: EdgeLabel[],
  ring: Position[] | null,
  project: ScreenProjector,
  unproject: ScreenUnprojector,
  parcel: PolygonGeometry | null = null,
  selectedEdge: number | null = null,
): EdgeLabel[] {
  const closed = ring !== null && ring.length >= 3;
  const ringScreen = closed ? ring.map(project) : null;
  const local = closed ? localProjector(ring[0]).project : null;
  const out: EdgeLabel[] = [];
  for (const l of visibleEdgeLabels(labels, project)) {
    const a = project(l.from);
    const b = project(l.to);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const sign = ringScreen === null || signedAreaPx(ringScreen) >= 0 ? 1 : -1;
    const nx = ((b.y - a.y) / len) * sign;
    const ny = (-(b.x - a.x) / len) * sign;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const selected = selectedEdge !== null && l.edge === selectedEdge;
    const offset = EDGE_LABEL_SCREEN_OFFSET_PX + (selected ? EDGE_LABEL_SELECTED_EXTRA_OFFSET_PX : 0);
    const outside = unproject({ x: mx + nx * offset, y: my + ny * offset });
    const flip = parcel !== null && local !== null && !clearOfBoundary(outside, parcel, local);
    const position = flip ? unproject({ x: mx - nx * EDGE_LABEL_INWARD_OFFSET_PX, y: my - ny * EDGE_LABEL_INWARD_OFFSET_PX }) : outside;
    out.push({ ...l, position, ...(flip ? { flipped: true } : {}), ...(selected ? { selected: true } : {}) });
  }
  return out;
}

export function edgeLabels(points: Position[], cursor: Position | null, closed: boolean): EdgeLabel[] {
  if (points.length === 0) return [];
  const { project } = localProjector(points[0]);
  const out: EdgeLabel[] = [];
  const add = (a: Position, b: Position, live: boolean, edge: number) => {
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
      edge,
      text: formatEdgeM(lengthM),
    });
  };
  for (let i = 0; i + 1 < points.length; i++) add(points[i], points[i + 1], false, i);
  if (closed) {
    if (points.length > 2) add(points[points.length - 1], points[0], false, points.length - 1);
  } else if (cursor) {
    add(points[points.length - 1], cursor, true, points.length - 1);
  }
  return out;
}
