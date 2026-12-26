import type { PolygonGeometry, Position } from '../geo';
import { itemsOf, type SiteData } from '../site';
import { insideRing } from './clip';
import { parcelCentre } from './measure';
import { localProjector, type Metres } from './projection';
import type { ParcelEdge } from './streetEdge';

/** Just past the boundary, where the road reserve starts if there is one. */
const STEP_OUT_M = 0.5;
/** The middle of a wide road can be this far from the lot. */
const REACH_M = 40;
const SAMPLES = [0.1, 0.3, 0.5, 0.7, 0.9];

/** What a boundary faces. A lane is a road with no name, or one named as a lane. */
export interface Frontage {
  kind: 'street' | 'lane';
  name: string | null;
  /** The lot's address is on this road. */
  address: boolean;
}

const isLane = (name: string | null) => name === null || /\b(lane|alley|walk|walkway|path)$/i.test(name);

function onLot(parcel: PolygonGeometry, p: Position): boolean {
  const polygons = parcel.type === 'Polygon' ? [parcel.coordinates as Position[][]] : (parcel.coordinates as Position[][][]);
  return polygons.some(([outer, ...holes]) => insideRing(p, outer) && !holes.some((h) => insideRing(p, h)));
}

/** Metres along the ray from `p` in unit direction `d` to the line a-b, or null if they don't meet. */
function rayHits(p: Metres, d: Metres, a: Metres, b: Metres): number | null {
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const cross = d[0] * ey - d[1] * ex;
  if (Math.abs(cross) < 1e-9) return null;
  const t = ((a[0] - p[0]) * ey - (a[1] - p[1]) * ex) / cross;
  const u = ((a[0] - p[0]) * d[1] - (a[1] - p[1]) * d[0]) / cross;
  return t >= 0 && u >= 0 && u <= 1 ? t : null;
}

/**
 * Which boundaries are on a street, from Vicmap's road reserves and road centrelines.
 * null when the roads didn't load or no boundary touches one, so the guess from neighbouring lots stands.
 */
export function frontagesOf(parcel: PolygonGeometry, edges: ParcelEdge[], site: Pick<SiteData, 'roads' | 'reserves' | 'addresses'>): (Frontage | null)[] | null {
  if (site.roads.state !== 'ok' || site.reserves.state !== 'ok') return null;
  const { project } = localProjector(parcelCentre(parcel));
  const toMetres = (line: Position[]) => line.map((p) => project([p[0], p[1]]));
  const reserves = site.reserves.items.map((rings) => rings.map(toMetres));
  const roads = site.roads.items.map((r) => ({ name: r.name, line: toMetres(r.line) }));
  const labels = itemsOf(site.addresses).filter((a) => onLot(parcel, a.at)).map((a) => a.label);
  const inReserve = (p: Metres) => reserves.some(([outer, ...holes]) => insideRing(p, outer) && !holes.some((h) => insideRing(p, h)));

  const found = edges.map((e): Frontage | null => {
    const facing = (e.facingDeg * Math.PI) / 180;
    const out: Metres = [Math.sin(facing), Math.cos(facing)];
    const starts = SAMPLES.map((t): Metres => [e.a[0] + t * (e.b[0] - e.a[0]) + STEP_OUT_M * out[0], e.a[1] + t * (e.b[1] - e.a[1]) + STEP_OUT_M * out[1]]).filter(inReserve);
    if (starts.length * 2 <= SAMPLES.length) return null;
    const names = starts.flatMap((p) => {
      let nearest: { m: number; name: string | null } | null = null;
      for (const road of roads) {
        for (let i = 0; i + 1 < road.line.length; i++) {
          const m = rayHits(p, out, road.line[i], road.line[i + 1]);
          if (m !== null && m <= REACH_M && (nearest === null || m < nearest.m)) nearest = { m, name: road.name };
        }
      }
      return nearest ? [nearest.name] : [];
    });
    const count = (name: string | null) => names.filter((n) => n === name).length;
    const name = names.reduce<string | null>((best, n) => (count(n) > count(best) ? n : best), null);
    const address = name !== null && labels.some((l) => l.includes(` ${name.toUpperCase()} `));
    return { kind: isLane(name) && !address ? 'lane' : 'street', name, address };
  });
  if (!found.some(Boolean)) return null;
  // With no street at all, the lane is the lot's only way in.
  return found.some((f) => f?.kind === 'street') ? found : found.map((f) => f && { ...f, kind: 'street' });
}
