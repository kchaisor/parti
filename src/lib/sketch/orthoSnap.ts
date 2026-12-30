import type { PolygonGeometry, Position } from '../geo';
import { localProjector, type Metres } from './projection';
import {
  SNAP_EDGE_TIE_M,
  SNAP_GUIDE_EXTEND_M,
  SNAP_MIN_REFERENCE_EDGE_M,
  SNAP_MIN_SEGMENT_M,
  SNAP_ORTHO_TOLERANCE_DEG,
} from './tolerances';

export type OrthoKind = 'perpendicular' | 'parallel';
export type Edge = [Position, Position];

export interface OrthoSnap {
  point: Position;
  kind: OrthoKind | null;
  edge: Edge | null;
}

export const SNAP_MARK_TEXT: Record<OrthoKind, string> = { perpendicular: 'perpendicular', parallel: 'parallel' };

const RAD_TO_DEG = 180 / Math.PI;

function boundaryEdges(parcel: PolygonGeometry): Edge[] {
  const polygons = (parcel.type === 'Polygon' ? [parcel.coordinates] : parcel.coordinates) as number[][][][];
  const edges: Edge[] = [];
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (let i = 0; i + 1 < ring.length; i++) edges.push([ring[i] as Position, ring[i + 1] as Position]);
    }
  }
  return edges;
}

function distanceToSegment(a: Metres, b: Metres): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / len2));
  return Math.hypot(a[0] + t * dx, a[1] + t * dy);
}

export function orthoSnap(
  last: Position,
  cursor: Position,
  parcel: PolygonGeometry | null,
  toleranceDeg: number = SNAP_ORTHO_TOLERANCE_DEG,
  disabled = false,
): OrthoSnap {
  const none: OrthoSnap = { point: cursor, kind: null, edge: null };
  if (disabled || !parcel) return none;
  const { project, unproject } = localProjector(last);
  const [cx, cy] = project(cursor);
  const length = Math.hypot(cx, cy);
  if (length < SNAP_MIN_SEGMENT_M) return none;

  const measured = boundaryEdges(parcel)
    .map((edge) => ({ edge, a: project(edge[0]), b: project(edge[1]) }))
    .filter(({ a, b }) => Math.hypot(b[0] - a[0], b[1] - a[1]) >= SNAP_MIN_REFERENCE_EDGE_M)
    .map((m) => ({ ...m, distance: distanceToSegment(m.a, m.b) }));
  if (measured.length === 0) return none;
  const nearest = Math.min(...measured.map((m) => m.distance));

  let best: { error: number; kind: OrthoKind; edge: Edge; ux: number; uy: number } | null = null;
  for (const m of measured) {
    if (m.distance > nearest + SNAP_EDGE_TIE_M) continue;
    const el = Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1]);
    const dx = (m.b[0] - m.a[0]) / el;
    const dy = (m.b[1] - m.a[1]) / el;
    const dot = cx * dx + cy * dy;
    const cross = cx * dy - cy * dx;
    const parallelError = Math.atan2(Math.abs(cross), Math.abs(dot)) * RAD_TO_DEG;
    const perpendicularError = 90 - parallelError;
    const candidates: { error: number; kind: OrthoKind; ux: number; uy: number }[] = [
      { error: parallelError, kind: 'parallel', ux: Math.sign(dot || 1) * dx, uy: Math.sign(dot || 1) * dy },
      { error: perpendicularError, kind: 'perpendicular', ux: -dy * Math.sign(-cross || 1), uy: dx * Math.sign(-cross || 1) },
    ];
    for (const c of candidates) if (c.error <= toleranceDeg && (!best || c.error < best.error)) best = { ...c, edge: m.edge };
  }
  if (!best) return none;

  const t = cx * best.ux + cy * best.uy;
  return { point: unproject([best.ux * t, best.uy * t]), kind: best.kind, edge: best.edge };
}

/** The next leg of a line: square to the leg before it if it is close to that, or else to the lot. */
export function legSnap(points: Position[], cursor: Position, parcel: PolygonGeometry | null, disabled = false): OrthoSnap {
  const last = points[points.length - 1];
  const before = points[points.length - 2];
  const square = before ? orthoSnap(last, cursor, { type: 'Polygon', coordinates: [[before, last]] }, SNAP_ORTHO_TOLERANCE_DEG, disabled) : null;
  return square?.kind ? square : orthoSnap(last, cursor, parcel, SNAP_ORTHO_TOLERANCE_DEG, disabled);
}

export function guideLine(edge: Edge, extendM: number = SNAP_GUIDE_EXTEND_M): Position[] {
  const { project, unproject } = localProjector(edge[0]);
  const [bx, by] = project(edge[1]);
  const len = Math.hypot(bx, by);
  if (len === 0) return [edge[0], edge[1]];
  const ux = bx / len;
  const uy = by / len;
  return [unproject([-ux * extendM, -uy * extendM]), unproject([bx + ux * extendM, by + uy * extendM])];
}
