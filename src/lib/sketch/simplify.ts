import type { Position } from '../geo';
import { polygonAreaM2 } from './measure';
import { localProjector, type Metres } from './projection';
import { DUPLICATE_POINT_M, MIN_OUTLINE_AREA_M2, SIMPLIFY_TOLERANCE_M } from './tolerances';

export { MIN_OUTLINE_AREA_M2, SIMPLIFY_TOLERANCE_M };

function distanceToChord(p: Metres, a: Metres, b: Metres): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  return Math.abs(dx * (p[1] - a[1]) - dy * (p[0] - a[0])) / len;
}

function douglasPeucker(pts: Metres[], tolerance: number): number[] {
  const keep = new Set<number>([0, pts.length - 1]);
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [lo, hi] = stack.pop()!;
    let worst = -1;
    let worstD = tolerance;
    for (let i = lo + 1; i < hi; i++) {
      const d = distanceToChord(pts[i], pts[lo], pts[hi]);
      if (d > worstD) {
        worst = i;
        worstD = d;
      }
    }
    if (worst >= 0) {
      keep.add(worst);
      stack.push([lo, worst], [worst, hi]);
    }
  }
  return [...keep].sort((a, b) => a - b);
}

export function simplifyStroke(stroke: Position[]): Position[] | null {
  if (stroke.length < 3) return null;
  const { project } = localProjector(stroke[0]);
  const pts: Metres[] = [];
  const src: Position[] = [];
  stroke.forEach((p, i) => {
    const m = project(p);
    const prev = pts[pts.length - 1];
    if (prev && Math.hypot(m[0] - prev[0], m[1] - prev[1]) < DUPLICATE_POINT_M && i < stroke.length - 1) return;
    pts.push(m);
    src.push(p);
  });
  if (pts.length < 3) return null;

  const ring = douglasPeucker(pts, SIMPLIFY_TOLERANCE_M).map((i) => ({ m: pts[i], p: src[i] }));
  const first = ring[0].m;
  const last = ring[ring.length - 1].m;
  if (ring.length > 3 && Math.hypot(last[0] - first[0], last[1] - first[1]) <= SIMPLIFY_TOLERANCE_M * 2) ring.pop();

  for (let removed = true; removed && ring.length > 3; ) {
    removed = false;
    for (let i = 0; i < ring.length; i++) {
      const prev = ring[(i + ring.length - 1) % ring.length].m;
      const next = ring[(i + 1) % ring.length].m;
      if (distanceToChord(ring[i].m, prev, next) <= SIMPLIFY_TOLERANCE_M) {
        ring.splice(i, 1);
        removed = true;
        break;
      }
    }
  }

  const out = ring.map((r) => r.p);
  return out.length >= 3 && polygonAreaM2(out) >= MIN_OUTLINE_AREA_M2 ? out : null;
}
