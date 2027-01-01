import type { PolygonGeometry, Position } from '../geo';
import type { Tree } from '../site';
import { insideRing, signedAreaM } from './clip';
import { GROUND_KINDS, TREE_SIZES, type GroundArea, type GroundKind, type Grounds, type PlantedTree, type TreeSize } from './grounds';
import { parcelCentre, pointSegmentDistance } from './measure';
import { openGroundM2 } from './openGround';
import { localProjector, type Metres } from './projection';
import { KEPT_TREE } from './standards';
import type { ParcelEdge } from './streetEdge';

const CELL_M = 0.5;
/** Very large lots are measured on a coarser grid, so the page stays quick. */
const MOST_CELLS = 40000;

/** What landscaping has to work around. */
export interface OpenLot {
  parcel: PolygonGeometry;
  /** The ground the buildings cover, less courtyards and notches. */
  built: Position[][];
  footprintsM2: number[];
  /** Trees already there that count towards the canopy. */
  existing: Tree[];
}

interface Grid {
  cellM: number;
  cells: Metres[];
  /** For each cell, whether no building stands on it. */
  open: boolean[];
  /** The cells within this far of a spot. */
  within: (at: Metres, radiusM: number) => number[];
}

const polygonsOf = (g: PolygonGeometry): Position[][][] => (g.type === 'Polygon' ? [g.coordinates as Position[][]] : (g.coordinates as Position[][][]));

function lotIn({ parcel, built }: Pick<OpenLot, 'parcel' | 'built'>) {
  const { project, unproject } = localProjector(parcelCentre(parcel));
  const at = (p: Position) => project([p[0], p[1]]);
  const polygons = polygonsOf(parcel).map((rings) => rings.map((r) => r.map(at)));
  const walls = built.map((r) => r.map(at));
  const inLot = (p: Metres) => polygons.some(([outer, ...holes]) => insideRing(p, outer) && !holes.some((h) => insideRing(p, h)));
  const isBuilt = (p: Metres) => walls.some((w) => insideRing(p, w));
  return { at, unproject, polygons, walls, inLot, isBuilt, isOpen: (p: Metres) => inLot(p) && !isBuilt(p) };
}
type Lot = ReturnType<typeof lotIn>;

function gridOf({ polygons, inLot, isBuilt }: Lot, lotM2: number): Grid {
  const cellM = Math.max(CELL_M, Math.sqrt(lotM2 / MOST_CELLS));
  const corners = polygons.flatMap(([outer]) => outer);
  const [x0, y0] = [0, 1].map((k) => Math.min(...corners.map((p) => p[k])));
  const [x1, y1] = [0, 1].map((k) => Math.max(...corners.map((p) => p[k])));
  const cells: Metres[] = [];
  const columns = Math.ceil((x1 - x0) / cellM);
  const rows = Math.ceil((y1 - y0) / cellM);
  const index = new Int32Array(columns * rows).fill(-1);
  for (let i = 0; i < columns; i++) {
    for (let j = 0; j < rows; j++) {
      const c: Metres = [x0 + (i + 0.5) * cellM, y0 + (j + 0.5) * cellM];
      if (inLot(c)) index[i * rows + j] = cells.push(c) - 1;
    }
  }
  const within = ([x, y]: Metres, radiusM: number) => {
    const found: number[] = [];
    const range = (v: number, from: number, n: number) => [Math.max(0, Math.floor((v - radiusM - from) / cellM)), Math.min(n - 1, Math.floor((v + radiusM - from) / cellM))];
    const [i0, i1] = range(x, x0, columns);
    const [j0, j1] = range(y, y0, rows);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const k = index[i * rows + j];
        if (k >= 0 && Math.hypot(cells[k][0] - x, cells[k][1] - y) < radiusM) found.push(k);
      }
    }
    return found;
  };
  return { cellM, cells, open: cells.map((c) => !isBuilt(c)), within };
}

/** Whether a tree can be planted here: on the lot, and not under a building. */
export const canPlant = (lot: Pick<OpenLot, 'parcel' | 'built'>, at: Position): boolean => {
  const l = lotIn(lot);
  return l.isOpen(l.at(at));
};

/** Whether a tree already there counts towards the canopy: high enough, and clear of every building. */
export function countsAsKept(tree: Tree, lot: Pick<OpenLot, 'parcel' | 'built'>): boolean {
  const l = lotIn(lot);
  const at = l.at(tree.at);
  return tree.heightM >= KEPT_TREE.heightM && !l.isBuilt(at) && l.walls.every((w) => w.every((p, i) => pointSegmentDistance(at, [p, w[(i + 1) % w.length]]) >= KEPT_TREE.clearM));
}

/** Places in the list of the trees a building now stands on. */
export function buriedTrees(trees: readonly PlantedTree[], lot: Pick<OpenLot, 'parcel' | 'built'>): number[] {
  const l = lotIn(lot);
  return trees.flatMap((t, i) => (l.isBuilt(l.at(t.at)) ? [i] : []));
}

export interface GroundFigures {
  lotM2: number;
  /** An exact sum. The rest are measured on a grid, and add up to it. */
  openM2: number;
  byKind: Record<GroundKind, number>;
  /** Open ground with nothing drawn on it. */
  bareM2: number;
  /** The share of the lot under trees once the new ones are grown. Where crowns overlap the ground counts once. */
  canopyM2: number;
}

interface Crown {
  at: Metres;
  radiusM: number;
}
const crownsOf = (lot: Lot, trees: readonly PlantedTree[], existing: readonly Tree[]): Crown[] => [
  ...trees.map((t) => ({ at: lot.at(t.at), radiusM: TREE_SIZES[t.size].canopyM / 2 })),
  ...existing.map((t) => ({ at: lot.at(t.at), radiusM: t.canopyRadiusM })),
];

export function groundFigures(on: OpenLot, grounds: Grounds): GroundFigures {
  const lot = lotIn(on);
  const lotM2 = openGroundM2(on.parcel, []);
  const openM2 = openGroundM2(on.parcel, on.footprintsM2);
  const { cells, open, within } = gridOf(lot, lotM2);
  const buried = new Set(buriedTrees(grounds.trees ?? [], on));
  const crowns = crownsOf(lot, (grounds.trees ?? []).filter((_, i) => !buried.has(i)), on.existing);
  const areas = [...(grounds.areas ?? [])].reverse().map((a) => ({ kind: a.kind, ring: a.ring.map(lot.at) }));
  const count = { bare: 0, ...Object.fromEntries(Object.keys(GROUND_KINDS).map((k) => [k, 0])) } as Record<GroundKind | 'bare', number>;
  let openCells = 0;
  const shaded = new Set(crowns.flatMap((k) => within(k.at, k.radiusM))).size;
  cells.forEach((c, i) => {
    if (!open[i]) return;
    openCells++;
    count[areas.find((a) => insideRing(c, a.ring))?.kind ?? 'bare']++;
  });
  const m2 = (n: number) => (openCells ? (n / openCells) * openM2 : 0);
  return {
    lotM2,
    openM2,
    byKind: { lawn: m2(count.lawn), planting: m2(count.planting), paving: m2(count.paving) },
    bareM2: m2(count.bare),
    canopyM2: cells.length ? (shaded / cells.length) * lotM2 : 0,
  };
}

/** All of these are Parti's own guesses. */
const BED_M = 1.5;
/** A bed needs this much clear ground in from the boundary, so a side path isn't planted over. */
const BED_CLEAR_M = 3;
const LEAST_BED_M = 3;
const PATH_M = 1.5;
const LONGEST_PATH_M = 40;
/** Where there is no figure to meet. */
const USUAL_CANOPY = 0.1;
/** A little over, because the crowns are measured on a grid. */
const OVER = 1.05;
const CANDIDATE_M = 1;
/** Very large lots try fewer spots, so a suggestion still comes at once. */
const MOST_SPOTS = 4000;
const EASEMENT_CLEAR_M = 2;
const PATH_CLEAR_M = 1;
const LARGE_LOT_M2 = 1500;
const MOST_TREES = 80;

type Segment = [Metres, Metres];
const midway = ([a, b]: Segment, t: number): Metres => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** Beds along the side and rear boundaries, wherever there is room to walk past them. */
function bedsIn(lot: Lot, edges: ParcelEdge[]): Metres[][] {
  return edges.filter((e) => !e.street && e.lengthM >= LEAST_BED_M).flatMap(({ a, b, lengthM }) => {
    const left: Metres = [-(b[1] - a[1]) / lengthM, (b[0] - a[0]) / lengthM];
    const mid = midway([a, b], 0.5);
    const side = lot.inLot([mid[0] + left[0] * 0.1, mid[1] + left[1] * 0.1]) ? 1 : -1;
    const inward = (p: Metres, m: number): Metres => [p[0] + left[0] * side * m, p[1] + left[1] * side * m];
    const n = Math.round(lengthM);
    const clear = Array.from({ length: n }, (_, i) => [0.5, BED_M, BED_CLEAR_M].every((m) => lot.isOpen(inward(midway([a, b], (i + 0.5) / n), m))));
    // The last metre into a corner always looks across another boundary, so the run carries on into it.
    const beds: Metres[][] = [];
    for (let i = 0; i < n; i++) {
      if (!clear[i]) continue;
      let j = i;
      while (j + 1 < n && clear[j + 1]) j++;
      const reach = Math.ceil(BED_CLEAR_M);
      const from = i <= reach && Array.from({ length: i }, (_, k) => lot.isOpen(inward(midway([a, b], (k + 0.5) / n), 0.5))).every(Boolean) ? 0 : i;
      const to = n - 1 - j <= reach && Array.from({ length: n - 1 - j }, (_, k) => lot.isOpen(inward(midway([a, b], (j + 1.5 + k) / n), 0.5))).every(Boolean) ? n : j + 1;
      const [p, q] = [midway([a, b], from / n), midway([a, b], to / n)];
      if (((to - from) / n) * lengthM >= LEAST_BED_M) beds.push([p, q, inward(q, BED_M), inward(p, BED_M)]);
      i = j;
    }
    return beds;
  });
}

/** A straight path from a door to the nearest point on the street, or null where a building or another lot is in the way. */
function pathFrom(lot: Lot, door: Metres, streets: Segment[]): { ring: Metres[]; line: Segment } | null {
  const near = streets.map(([a, b]): { to: Metres; m: number } => {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((door[0] - a[0]) * dx + (door[1] - a[1]) * dy) / (dx * dx + dy * dy)));
    const to = midway([a, b], t);
    return { to, m: Math.hypot(to[0] - door[0], to[1] - door[1]) };
  });
  const best = near.reduce<(typeof near)[number] | null>((all, s) => (all && all.m <= s.m ? all : s), null);
  if (!best || best.m < 0.5 || best.m > LONGEST_PATH_M) return null;
  const line: Segment = [door, best.to];
  const steps = Math.ceil(best.m / CELL_M);
  for (let i = 1; i < steps; i++) if (!lot.isOpen(midway(line, i / steps))) return null;
  const off: Metres = [(-(best.to[1] - door[1]) / best.m) * (PATH_M / 2), ((best.to[0] - door[0]) / best.m) * (PATH_M / 2)];
  const aside = (p: Metres, s: number): Metres => [p[0] + off[0] * s, p[1] + off[1] * s];
  return { ring: [aside(door, 1), aside(best.to, 1), aside(best.to, -1), aside(door, -1)], line };
}

export interface ToSuggest extends OpenLot {
  edges: ParcelEdge[];
  doors: Position[];
  easements: Position[][];
  /** Null where there is no figure. */
  canopyNeedM2: number | null;
}

/** Lawn over the open ground, beds along the side and rear boundaries, a path to each door, and enough trees for the canopy. */
export function suggestGrounds(q: ToSuggest): Grounds {
  const lot = lotIn(q);
  const lotM2 = openGroundM2(q.parcel, []);
  const streets = q.edges.filter((e) => e.street).map((e): Segment => [e.a, e.b]);
  const paths = q.doors.flatMap((d) => pathFrom(lot, lot.at(d), streets) ?? []);
  const beds = bedsIn(lot, q.edges);
  const area = (kind: GroundKind) => (ring: Metres[]): GroundArea => ({ kind, ring: (signedAreaM(ring) < 0 ? [...ring].reverse() : ring).map(lot.unproject) });
  const whole = lot.polygons.map(([outer]) => outer.slice(0, -1));
  const areas = [...whole.map(area('lawn')), ...beds.map(area('planting')), ...paths.map((p) => area('paving')(p.ring))];

  // Trees go where each covers the most new ground, the first of them in the front garden.
  const { cells, open, cellM, within } = gridOf(lot, lotM2);
  const need = ((q.canopyNeedM2 ?? USUAL_CANOPY * lotM2) * OVER) / cellM ** 2;
  const covered = new Uint8Array(cells.length);
  let total = 0;
  const shade = ({ at, radiusM }: Crown) =>
    within(at, radiusM).forEach((i) => {
      if (covered[i]) return;
      covered[i] = 1;
      total++;
    });
  const standing = crownsOf(lot, [], q.existing);
  standing.forEach(shade);

  const edgesOf = (rings: Metres[][]) => rings.flatMap((r) => r.map((p, i): Segment => [p, r[(i + 1) % r.length]]));
  const walls = edgesOf(lot.walls);
  const boundary = edgesOf(lot.polygons.flat());
  const easements = q.easements.flatMap((l) => l.slice(1).map((p, i): Segment => [lot.at(l[i]), lot.at(p)]));
  const least = (p: Metres, to: Segment[]) => to.reduce((m, s) => Math.min(m, pointSegmentDistance(p, s)), Infinity);
  const every = Math.max(1, Math.round(Math.max(CANDIDATE_M, Math.sqrt(lotM2 / MOST_SPOTS)) / cellM));
  const spots = cells.flatMap((at, i) => {
    if (!open[i] || Math.round(at[0] / cellM) % every || Math.round(at[1] / cellM) % every) return [];
    if (least(at, easements) < EASEMENT_CLEAR_M || least(at, paths.map((p) => p.line)) < PATH_M / 2 + PATH_CLEAR_M) return [];
    return [{ at, wallM: least(at, walls), edgeM: least(at, boundary), streetM: least(at, streets) }];
  });
  // In front of every building: nearer the street than any wall is.
  const frontM = lot.walls.flat().reduce((m, p) => Math.min(m, least(p, streets)), Infinity);
  const placed: Crown[] = [...standing];
  const trees: PlantedTree[] = [];
  const plant = (size: TreeSize, front: boolean): boolean => {
    const radiusM = TREE_SIZES[size].canopyM / 2;
    let best: { at: Metres; gain: number } | null = null;
    for (const s of spots) {
      // The crown clears the walls. It may reach a little over the boundary.
      if (s.wallM < radiusM || s.edgeM < radiusM / 2 || (front && s.streetM >= frontM)) continue;
      if (placed.some((t) => Math.hypot(s.at[0] - t.at[0], s.at[1] - t.at[1]) < (radiusM + t.radiusM) * 0.9)) continue;
      const gain = within(s.at, radiusM).reduce((n, i) => n + 1 - covered[i], 0);
      if (!best || gain > best.gain) best = { at: s.at, gain };
    }
    if (!best) return false;
    const crown = { at: best.at, radiusM };
    shade(crown);
    placed.push(crown);
    trees.push({ at: lot.unproject(best.at), size });
    return true;
  };
  const sizes: TreeSize[] = lotM2 > LARGE_LOT_M2 ? ['large', 'medium', 'small'] : ['medium', 'small'];
  if (streets.length) sizes.some((size) => plant(size, true));
  for (const size of sizes) while (total < need && trees.length < MOST_TREES && plant(size, false));
  return { areas, trees };
}
