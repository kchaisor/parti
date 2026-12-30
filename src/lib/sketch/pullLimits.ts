import type { PolygonGeometry, Position } from '../geo';
import type { BuildingKind } from './buildingTypes';
import { heightsOf, topOf } from './floors';
import type { DropUnder } from './levels';
import { parcelCentre, segmentDistance } from './measure';
import { localProjector } from './projection';
import { boundaryWallAllowedM, facesSouth, lengthOnBoundary, parcelAreaM2, sameWay, type Wall } from './standardChecks';
import { BOUNDARY_WALL, MID_RISE_STREET, SIDE_SETBACKS, baseZone, codeFor, type SideSetback } from './standards';
import type { Form } from './state';
import { tiersOf } from './stepBacks';
import type { ParcelEdge } from './streetEdge';

/** What the setbacks on a lot depend on, besides the building and the parcel. */
export interface SetbackLot {
  /** null while the zone is loading or its lookup failed. */
  zones: string[] | null;
  edges: ParcelEdge[];
  /** Left out, the ground is flat. */
  dropUnder?: DropUnder;
}

/** Round-off only, so a wall already held at a setback is not found past it. */
const SLACK_M = 1e-5;

interface Part {
  heightM: number;
  walls: Wall[];
  /** Metres from each wall to each boundary, by boundary then wall. */
  away: number[][];
}

const tiersIn = (f: Form, ring = f.ring) => tiersOf(ring, f.split ?? { storeys: f.suggestions.storeys }, f.steps);

/** Says which limit an outline passes, as a short label, or null when it passes none. */
export type SetbackGuard = (ring: Position[]) => string | null;

/**
 * The setbacks that stop a pull on this building. Null where Parti has no figure to stop at.
 * A wall that starts out too close may stay there or move away, but not go closer.
 */
export function setbackGuard(form: Form, kind: BuildingKind, parcel: PolygonGeometry, { zones, edges, dropUnder }: SetbackLot): SetbackGuard | null {
  const found = [...new Set(zones?.map(baseZone))];
  const streets = edges.filter((e) => e.street);
  // The same cases the setback checks leave alone.
  if (found.length !== 1 || !streets.length || streets.length === edges.length) return null;
  const code = codeFor(kind, Math.max(...tiersIn(form).map((t) => t.storeys)), found[0], parcelAreaM2(parcel));
  if (!code || !SIDE_SETBACKS[code.clause].length) return null;

  const { project } = localProjector(parcelCentre(parcel));
  const heights = heightsOf(form);
  // On a corner Parti can't tell which street is the front, so it stops at the figure that holds for both.
  const corner = streets.some((e) => !sameWay(e, streets[0]));
  const streetM = code.clause === '57' ? (corner ? MID_RISE_STREET.sideStreetM : MID_RISE_STREET.frontM) : null;

  const partsOf = (ring: Position[]) => {
    const parts = new Map<string, Part>();
    const onGround: Wall[] = [];
    for (const t of tiersIn(form, ring)) {
      const m = t.ring.map(project);
      const walls = m.map((p, i): Wall => [p, m[(i + 1) % m.length]]);
      if (t.from === 1) onGround.push(...walls);
      parts.set(`${t.path}/${t.from}`, { heightM: topOf(heights, t.storeys) + (dropUnder?.({ ...form, ring }, t) ?? 0), walls, away: edges.map((e) => walls.map((w) => segmentDistance(w, [e.a, e.b]))) });
    }
    return { parts, onBoundaryM: edges.map((e) => (e.street ? 0 : lengthOnBoundary(onGround, e))) };
  };
  type Parts = ReturnType<typeof partsOf>;
  const start = partsOf(form.ring);

  /** Metres of the setback most overstepped, or null. `from` is where the walls may stay. */
  const passes = (rule: SideSetback, now: Parts, from: Parts | null): number | null => {
    let worst: { needM: number; shortM: number } | null = null;
    for (const [key, part] of now.parts) {
      const before = from?.parts.get(key);
      const low = part.heightM <= BOUNDARY_WALL.maxHeightM + SLACK_M;
      edges.forEach((e, k) => {
        const needM = e.street ? streetM : rule.needM(part.heightM, facesSouth(e));
        if (needM === null) return;
        const was = before?.away[k];
        const sameWalls = was?.length === part.walls.length;
        const nearest = was ? Math.min(...was) : Infinity;
        part.away[k].forEach((d, i) => {
          if (d >= needM - SLACK_M || (low && !e.street && d <= BOUNDARY_WALL.withinM)) return;
          if (d >= (was && sameWalls ? was[i] : nearest) - SLACK_M) return;
          if (!worst || needM - d > worst.shortM) worst = { needM, shortM: needM - d };
        });
      });
    }
    return (worst as { needM: number } | null)?.needM ?? null;
  };

  // The code offers a choice of rules. A building that meets one has to go on meeting one.
  const all = SIDE_SETBACKS[code.clause];
  const met = all.filter((rule) => passes(rule, start, null) === null);
  const rules = met.length ? met : all;

  return (ring) => {
    const now = partsOf(ring);
    const over = rules.map((rule) => passes(rule, now, start));
    // The easiest rule to meet is the one that stops the wall.
    if (over.every((m) => m !== null)) return `${Math.min(...over).toFixed(1)} m setback`;
    for (const [k, e] of edges.entries()) {
      const allowedM = Math.max(boundaryWallAllowedM(e), start.onBoundaryM[k]);
      if (now.onBoundaryM[k] > allowedM + SLACK_M) return `${allowedM.toFixed(1)} m of wall on boundary`;
    }
    return null;
  };
}
