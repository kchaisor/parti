import type { PolygonGeometry } from '../geo';

type Pt = [number, number];

const outerRings = (g: PolygonGeometry): Pt[][] =>
  (g.type === 'Polygon' ? [g.coordinates as number[][][]] : (g.coordinates as number[][][][])).map((poly) => {
    const ring = poly[0].map((c): Pt => [c[0], c[1]]);
    const first = ring[0];
    const last = ring[ring.length - 1];
    return ring.length > 1 && first[0] === last[0] && first[1] === last[1] ? ring.slice(0, -1) : ring;
  });

function centroid(ring: Pt[]): Pt {
  const [ox, oy] = ring[0];
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ring.length; i++) {
    const x1 = ring[i][0] - ox;
    const y1 = ring[i][1] - oy;
    const x2 = ring[(i + 1) % ring.length][0] - ox;
    const y2 = ring[(i + 1) % ring.length][1] - oy;
    const w = x1 * y2 - x2 * y1;
    a += w;
    cx += (x1 + x2) * w;
    cy += (y1 + y2) * w;
  }
  if (a === 0) return ring[0];
  return [ox + cx / (3 * a), oy + cy / (3 * a)];
}

function contains(ring: Pt[], p: Pt): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function isStackedOn(parcel: PolygonGeometry, other: PolygonGeometry): boolean {
  const mine = outerRings(parcel);
  const theirs = outerRings(other);
  return mine.some((a) => {
    const ca = centroid(a);
    return theirs.some((b) => contains(a, centroid(b)) || contains(b, ca));
  });
}
