import type { Position } from '../geo';
import { localProjector } from './projection';

export interface RingHidden {
  edges: boolean[];
  vertices: boolean[];
}

export function hiddenOfRing(ring: Position[], cameraGround: Position): RingHidden {
  const n = ring.length;
  const none: RingHidden = { edges: ring.map(() => false), vertices: ring.map(() => false) };
  if (n < 3) return none;
  const { project } = localProjector(ring[0]);
  const pts = ring.map(project);
  const [cx, cy] = project(cameraGround);
  const area = pts.reduce((sum, p, i) => sum + (p[0] * pts[(i + 1) % n][1] - pts[(i + 1) % n][0] * p[1]), 0);
  const sign = area >= 0 ? 1 : -1;
  const edges = pts.map((a, i) => {
    const b = pts[(i + 1) % n];
    const nx = (b[1] - a[1]) * sign;
    const ny = -(b[0] - a[0]) * sign;
    return nx * (cx - (a[0] + b[0]) / 2) + ny * (cy - (a[1] + b[1]) / 2) <= 0;
  });
  return { edges, vertices: edges.map((_, i) => edges[i] && edges[(i + n - 1) % n]) };
}
