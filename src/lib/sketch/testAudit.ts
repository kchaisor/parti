import type { Position } from '../geo';
import { MIN_HOME_DEPTH_M, homeSize } from './apartmentRules';
import type { FloorPlan } from './apartments';
import { polygonAreaM2 } from './measure';
import { localProjector, type Metres } from './projection';
import { ORIGIN } from './testGeo';

const { project } = localProjector(ORIGIN);
type Wall = [Metres, Metres];
const wallsOf = (ring: Position[]): Wall[] => ring.map((p, i) => [project(p), project(ring[(i + 1) % ring.length])]);

/** How far two walls lie along each other. */
function along([a, b]: Wall, [c, d]: Wall): number {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (length < 0.01) return 0;
  const u = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  const at = (p: Metres) => (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1];
  const off = (p: Metres) => Math.abs((p[0] - a[0]) * u[1] - (p[1] - a[1]) * u[0]);
  if (off(c) > 0.1 || off(d) > 0.1) return 0;
  return Math.max(0, Math.min(length, Math.max(at(c), at(d))) - Math.max(0, Math.min(at(c), at(d))));
}
const shared = (p: Position[], q: Position[]) => Math.max(0, ...wallsOf(p).flatMap((a) => wallsOf(q).map((b) => along(a, b))));

export const partsOf = (f: FloorPlan): Position[][] => [...f.homes, ...f.premises, ...f.cores, ...f.spare].map((x) => x.ring).concat(f.corridors, f.lobbies);

/** Everything an architect would send back about one floor. */
export function faultsOf(f: FloorPlan): string[] {
  const faults: string[] = [];
  const doorTo = (ring: Position[]) => f.corridors.findIndex((k) => shared(ring, k) > 1);
  // Corridors that touch are one way out.
  const group = f.corridors.map((_, i) => i);
  for (let pass = 0; pass < group.length; pass++) f.corridors.forEach((p, i) => f.corridors.forEach((q, j) => { if (i !== j && shared(p, q) > 1) group[i] = group[j] = Math.min(group[i], group[j]); }));
  const lifts = new Set(f.cores.filter((c) => c.lifts.length).flatMap((c) => f.corridors.flatMap((k, i) => (shared(c.ring, k) > 1 ? [group[i]] : []))));
  f.homes.forEach((h) => {
    const door = doorTo(h.ring);
    const name = `${h.kind} ${Math.round(h.areaM2)} m²`;
    if (door < 0) faults.push(`${name} has no door to a corridor`);
    else if (f.cores.length && !lifts.has(group[door])) faults.push(`${name} can't reach a lift`);
    if (h.windowWallM < homeSize(h.kind).windowWallM - 0.05) faults.push(`${name} is short of window wall`);
    if (h.areaM2 < homeSize(h.kind).minM2 * 0.97) faults.push(`${name} is too small`);
    const pts = h.ring.map(project);
    const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
    const box = [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
    if (h.areaM2 / Math.max(...box) < 2.5 && Math.min(...box) < MIN_HOME_DEPTH_M) faults.push(`${name} is a sliver`);
  });
  f.cores.forEach((c, i) => { if (doorTo(c.ring) < 0) faults.push(`stair ${i + 1} opens onto no corridor`); });
  if (!f.escapes) faults.push('a front door is too far from a stair');
  const built = partsOf(f).reduce((sum, r) => sum + polygonAreaM2(r), 0);
  if (Math.abs(built - f.areaM2) > 1) faults.push(`${Math.round(built - f.areaM2)} m² missing or counted twice`);
  return faults;
}
