import type { PolygonGeometry, Position } from '../geo';
import type { Contour, Tree } from '../site';
import { insideRing } from './clip';
import { parcelCentre, pointSegmentDistance } from './measure';
import { localProjector, type Metres } from './projection';
import type { ParcelEdge } from './streetEdge';

/** Clause 52.37 (VC315, 24 Sep 2026): removing a tree this big can need a permit in the residential zones. */
export const CANOPY_TREE = { heightM: 5, canopyM: 4, clause: '52.37' };
/** Zone height limits allow 1 m more on ground steeper than this (Clause 32.08, VC330). */
export const SLOPING_DEG = 2.5;

/** Contours this far from the lot still say how its ground runs. */
const CONTOUR_REACH_M = 40;
const SAMPLE_M = 0.5;
/** An easement line this close to the boundary can belong to the lot next door. */
const ON_BOUNDARY_M = 0.3;

export const isCanopyTree = (t: Tree) => t.heightM >= CANOPY_TREE.heightM && 2 * t.canopyRadiusM >= CANOPY_TREE.canopyM;

const polygonsOf = (g: PolygonGeometry): Position[][][] => (g.type === 'Polygon' ? [g.coordinates as Position[][]] : (g.coordinates as Position[][][]));

function lotOf(parcel: PolygonGeometry) {
  const { project } = localProjector(parcelCentre(parcel));
  const at = (p: Position) => project([p[0], p[1]]);
  const polygons = polygonsOf(parcel).map((rings) => rings.map((ring) => ring.map(at)));
  const contains = (p: Metres) => polygons.some(([outer, ...holes]) => insideRing(p, outer) && !holes.some((h) => insideRing(p, h)));
  return { at, polygons, contains };
}

function sample(line: Metres[], everyM: number): Metres[] {
  return line.slice(1).flatMap((b, i) => {
    const a = line[i];
    const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / everyM));
    return Array.from({ length: steps + 1 }, (_, k): Metres => [a[0] + (k / steps) * (b[0] - a[0]), a[1] + (k / steps) * (b[1] - a[1])]);
  });
}

/** Trees whose trunk is on the lot. */
export function treesOn(parcel: PolygonGeometry, trees: Tree[]): Tree[] {
  const lot = lotOf(parcel);
  return trees.filter((t) => lot.contains(lot.at(t.at)));
}

/** Trees whose trunk is where the building stands. */
export const treesUnder = (ring: Position[], trees: Tree[]): Tree[] => trees.filter((t) => insideRing(t.at, ring));

/** Easement lines that run inside the lot, not just along its boundary. */
export function easementsOn(parcel: PolygonGeometry, easements: Position[][]): Position[][] {
  const lot = lotOf(parcel);
  const boundary = lot.polygons.flat().flatMap((ring) => ring.slice(1).map((b, i): [Metres, Metres] => [ring[i], b]));
  return easements.filter((line) => sample(line.map(lot.at), SAMPLE_M).some((p) => lot.contains(p) && boundary.every((s) => pointSegmentDistance(p, s) > ON_BOUNDARY_M)));
}

export function buildingOnEasement(ring: Position[], easements: Position[][]): boolean {
  const { project } = localProjector(ring[0]);
  const outline = ring.map(project);
  return easements.some((line) => sample(line.map((p) => project([p[0], p[1]])), SAMPLE_M).some((p) => insideRing(p, outline)));
}

/** few: not enough contours close by to tell. */
export type Slope = { kind: 'few' } | { kind: 'falls'; fallM: number; slopeDeg: number; towardsDeg: number };

/** How the ground runs across the lot: the flat plane that best fits the contours around it. */
export function slopeOf(parcel: PolygonGeometry, contours: Contour[]): Slope {
  const lot = lotOf(parcel);
  const corners = lot.polygons.flatMap(([outer]) => outer);
  const reach = Math.max(...corners.map((p) => Math.hypot(...p))) + CONTOUR_REACH_M;
  const points = contours.flatMap((c) =>
    sample(c.line.map(lot.at), 2)
      .filter((p) => Math.hypot(...p) <= reach)
      .map(([x, y]) => ({ x, y, z: c.altitudeM })),
  );
  if (new Set(points.map((p) => p.z)).size < 2) return { kind: 'few' };
  const mean = (f: (p: (typeof points)[number]) => number) => points.reduce((sum, p) => sum + f(p), 0) / points.length;
  const [mx, my, mz] = [mean((p) => p.x), mean((p) => p.y), mean((p) => p.z)];
  const xx = mean((p) => (p.x - mx) ** 2);
  const yy = mean((p) => (p.y - my) ** 2);
  const xy = mean((p) => (p.x - mx) * (p.y - my));
  const xz = mean((p) => (p.x - mx) * (p.z - mz));
  const yz = mean((p) => (p.y - my) * (p.z - mz));
  const det = xx * yy - xy * xy;
  if (det < 1e-6 * (xx + yy) ** 2) return { kind: 'few' };
  const east = (xz * yy - yz * xy) / det;
  const north = (yz * xx - xz * xy) / det;
  const heights = corners.map(([x, y]) => east * x + north * y);
  return {
    kind: 'falls',
    fallM: Math.max(...heights) - Math.min(...heights),
    slopeDeg: (Math.atan(Math.hypot(east, north)) * 180) / Math.PI,
    towardsDeg: ((Math.atan2(-east, -north) * 180) / Math.PI + 360) % 360,
  };
}

/** The streets and lanes the lot touches: the one in its address first, then by length. null when the roads aren't known. */
export function roadsBeside(edges: ParcelEdge[]): { streets: string[]; lanes: string[] } | null {
  if (!edges.length || edges[0].frontage === undefined) return null;
  const named = (kind: 'street' | 'lane') => {
    const lengths = new Map<string, number>();
    for (const { frontage, lengthM } of edges) {
      if (frontage?.kind !== kind) continue;
      const name = frontage.name ?? 'Unnamed';
      lengths.set(name, (lengths.get(name) ?? (frontage.address ? 1e6 : 0)) + lengthM);
    }
    return [...lengths].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  };
  return { streets: named('street'), lanes: named('lane') };
}
