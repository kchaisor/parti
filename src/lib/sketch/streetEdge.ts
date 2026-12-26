import type { PolygonGeometry } from '../geo';
import { parcelCentre, type Frame } from './measure';
import { localProjector, type Metres } from './projection';
import { signedAreaM } from './clip';
import { isStackedOn } from './stacked';

export type StreetEdgeMethod = 'unshared-edge' | 'longest-edge';

export interface StreetEdge extends Frame {
  method: StreetEdgeMethod;
  edgeLengthM: number;
}

const SHARED_TOLERANCE_M = 0.5;
const PARALLEL_TOLERANCE_RAD = (5 * Math.PI) / 180;
const SAMPLE_SPACING_M = 1;
const TIE_M = 1e-6;

type Segment = [Metres, Metres];

const polygonsOf = (g: PolygonGeometry): number[][][][] =>
  g.type === 'Polygon' ? [g.coordinates as number[][][]] : (g.coordinates as number[][][][]);

function openRing(ring: Metres[]): Metres[] {
  const first = ring[0];
  const last = ring[ring.length - 1];
  return ring.length > 1 && first[0] === last[0] && first[1] === last[1] ? ring.slice(0, -1) : ring;
}

const areaOf = (ring: Metres[]) => {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
};

function segmentsOf(ring: Metres[]): Segment[] {
  const r = openRing(ring);
  return r.map((p, i): Segment => [p, r[(i + 1) % r.length]]);
}

const directionOf = ([a, b]: Segment) => Math.atan2(b[1] - a[1], b[0] - a[0]);
const lengthOf = ([a, b]: Segment) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const lineAngle = (rad: number) => ((rad % Math.PI) + Math.PI) % Math.PI;

function pointSegmentDistance(p: Metres, [a, b]: Segment): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function parallel(a: Segment, b: Segment): boolean {
  const d = Math.abs(lineAngle(directionOf(a)) - lineAngle(directionOf(b)));
  return Math.min(d, Math.PI - d) <= PARALLEL_TOLERANCE_RAD;
}

function shared(edge: Segment, neighbourSegments: Segment[]): boolean {
  const candidates = neighbourSegments.filter((n) => lengthOf(n) > 0 && parallel(edge, n));
  if (candidates.length === 0) return false;
  const len = lengthOf(edge);
  const steps = Math.max(1, Math.ceil(len / SAMPLE_SPACING_M));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const p: Metres = [edge[0][0] + t * (edge[1][0] - edge[0][0]), edge[0][1] + t * (edge[1][1] - edge[0][1])];
    if (!candidates.some((n) => pointSegmentDistance(p, n) <= SHARED_TOLERANCE_M)) return false;
  }
  return true;
}

export interface ParcelEdge {
  a: Metres;
  b: Metres;
  lengthM: number;
  /** No loaded neighbour shares this edge, so it is a street, lane or reserve. */
  free: boolean;
  /** Compass direction the edge faces, away from the lot. */
  facingDeg: number;
}

/** The edges of the parcel's largest ring, in metres around the parcel centre. */
export function parcelEdges(parcel: PolygonGeometry, neighbours: PolygonGeometry[]): ParcelEdge[] {
  const { project } = localProjector(parcelCentre(parcel));
  const rings = polygonsOf(parcel).map((poly) => openRing(poly[0].map((c) => project([c[0], c[1]]))));
  const outer = rings.reduce<Metres[] | null>((best, r) => (best === null || areaOf(r) > areaOf(best) ? r : best), null);
  if (!outer || outer.length < 3 || areaOf(outer) === 0) return [];
  const neighbourSegments = neighbours.filter((g) => !isStackedOn(parcel, g)).flatMap((g) =>
    polygonsOf(g).flatMap((poly) => poly.flatMap((ring) => segmentsOf(ring.map((c) => project([c[0], c[1]]))))),
  );
  const turn = signedAreaM(outer) > 0 ? 1 : -1;
  return segmentsOf(outer)
    .filter((e) => lengthOf(e) > 0)
    .map((e) => ({
      a: e[0],
      b: e[1],
      lengthM: lengthOf(e),
      free: !shared(e, neighbourSegments),
      facingDeg: ((Math.atan2(turn * (e[1][1] - e[0][1]), -turn * (e[1][0] - e[0][0])) * 180) / Math.PI + 360) % 360,
    }));
}

/** Compass direction from the lot to its street, or null when no boundary stands out as one. */
export function streetFacingDeg(parcel: PolygonGeometry, neighbours: PolygonGeometry[]): number | null {
  const all = parcelEdges(parcel, neighbours);
  const free = all.filter((e) => e.free);
  return free.length > 0 && free.length < all.length ? free.reduce((best, e) => (e.lengthM > best.lengthM ? e : best)).facingDeg : null;
}

export function streetEdgeBearing(parcel: PolygonGeometry, neighbours: PolygonGeometry[]): StreetEdge | null {
  const all = parcelEdges(parcel, neighbours);
  if (all.length === 0) return null;
  const longest = (list: Segment[]) =>
    list.reduce((best, e) => {
      const d = lengthOf(e) - lengthOf(best);
      if (d > TIE_M) return e;
      if (d < -TIE_M) return best;
      return lineAngle(directionOf(e)) < lineAngle(directionOf(best)) ? e : best;
    });

  const free = all.filter((e) => e.free);
  const usable = free.length > 0 && free.length < all.length;
  const chosen = longest((usable ? free : all).map((e): Segment => [e.a, e.b]));
  return {
    angleRad: lineAngle(directionOf(chosen)),
    method: usable ? 'unshared-edge' : 'longest-edge',
    edgeLengthM: lengthOf(chosen),
  };
}
