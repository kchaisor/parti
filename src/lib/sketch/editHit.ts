import { EDGE_HINGE_ZONE_FRACTION, EDGE_HINGE_ZONE_PX, EDGE_HIT_MIN_LENGTH_PX, EDGE_HIT_RADIUS_PX, EDGE_PARALLEL_MIN_PX, HANDLE_HIT_MIN_PX, TOUCH_HINGE_ZONE_PX, TOUCH_HIT_RADIUS_PX, TOUCH_VERTEX_EDGE_FRACTION, VERTEX_HIT_RADIUS_PX } from './tolerances';

interface Px {
  x: number;
  y: number;
}

export type EditHit =
  | { kind: 'vertex'; vertex: number }
  | { kind: 'hinge'; edge: number; vertex: number; pivot: number }
  | { kind: 'parallel'; edge: number };

const ZONE_EPSILON_PX = 1e-9;

export const editHitKey = (hit: EditHit | null): string => (hit === null ? '' : JSON.stringify(hit));

export function hingeZonePx(lengthPx: number, touch = false): number {
  return Math.max(0, Math.min(touch ? TOUCH_HINGE_ZONE_PX : EDGE_HINGE_ZONE_PX, EDGE_HINGE_ZONE_FRACTION * lengthPx));
}

/** Touch corners are bigger, but shrink on a short edge so the edge itself stays reachable. */
function vertexRadiusPx(ring: Px[], i: number, touch: boolean): number {
  if (!touch) return VERTEX_HIT_RADIUS_PX;
  const n = ring.length;
  const to = (j: number) => Math.hypot(ring[j].x - ring[i].x, ring[j].y - ring[i].y);
  const shortest = Math.min(to((i + 1) % n), to((i + n - 1) % n));
  return Math.max(VERTEX_HIT_RADIUS_PX, Math.min(TOUCH_HIT_RADIUS_PX, TOUCH_VERTEX_EDGE_FRACTION * shortest));
}

export function hitTestEdit(ringScreen: Px[], pointer: Px, touch = false): EditHit | null {
  const n = ringScreen.length;
  if (n < 2) return null;

  let vertex = -1;
  let vertexDist = Infinity;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(pointer.x - ringScreen[i].x, pointer.y - ringScreen[i].y);
    if (d <= vertexRadiusPx(ringScreen, i, touch) && d < vertexDist) {
      vertex = i;
      vertexDist = d;
    }
  }
  if (vertex >= 0) return { kind: 'vertex', vertex };

  let edge = -1;
  let edgeDist = Infinity;
  let along = 0;
  let edgeLen = 0;
  for (let i = 0; i < n; i++) {
    const a = ringScreen[i];
    const b = ringScreen[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (!(len >= EDGE_HIT_MIN_LENGTH_PX)) continue;
    const u = Math.max(0, Math.min(1, ((pointer.x - a.x) * dx + (pointer.y - a.y) * dy) / (len * len)));
    const d = Math.hypot(pointer.x - (a.x + u * dx), pointer.y - (a.y + u * dy));
    if (d <= (touch ? TOUCH_HIT_RADIUS_PX : EDGE_HIT_RADIUS_PX) && d < edgeDist) {
      edge = i;
      edgeDist = d;
      along = u * len;
      edgeLen = len;
    }
  }
  if (edge < 0) return null;

  const j = (edge + 1) % n;
  const nearStart = along <= edgeLen - along;
  const toEnd = Math.min(along, edgeLen - along);
  const midHalf = Math.max(edgeLen / 2 - hingeZonePx(edgeLen, touch), HANDLE_HIT_MIN_PX / 2);
  if (edgeLen < EDGE_PARALLEL_MIN_PX || toEnd <= edgeLen / 2 - midHalf + ZONE_EPSILON_PX) {
    return nearStart ? { kind: 'hinge', edge, vertex: edge, pivot: j } : { kind: 'hinge', edge, vertex: j, pivot: edge };
  }
  return { kind: 'parallel', edge };
}
