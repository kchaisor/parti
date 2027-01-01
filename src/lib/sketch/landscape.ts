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
const DEEP_BED_M = 2.5;
/** A bed needs this much clear ground past it, so a side path isn't planted over. */
const BED_PASS_M = 1.5;
const TERRACE_M = 4;
const LEAST_TERRACE_M = 4;
/** A clearing smaller than this across isn't worth having. */
const LEAST_CLEARING_M = 5;
/** Trees in a row along the boundary. */
const ROW_EVERY_M = 5;
const ROW_IN_M = 2;
/** The woodland goes this far past the canopy figure. */
const WOODLAND_TIMES = 2;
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
function bedsIn(lot: Lot, edges: ParcelEdge[], deepM: number): Metres[][] {
  const clearM = deepM + BED_PASS_M;
  return edges.filter((e) => !e.street && e.lengthM >= LEAST_BED_M).flatMap(({ a, b, lengthM }) => {
    const left: Metres = [-(b[1] - a[1]) / lengthM, (b[0] - a[0]) / lengthM];
    const mid = midway([a, b], 0.5);
    const side = lot.inLot([mid[0] + left[0] * 0.1, mid[1] + left[1] * 0.1]) ? 1 : -1;
    const inward = (p: Metres, m: number): Metres => [p[0] + left[0] * side * m, p[1] + left[1] * side * m];
    const n = Math.round(lengthM);
    const clear = Array.from({ length: n }, (_, i) => [0.5, deepM, clearM].every((m) => lot.isOpen(inward(midway([a, b], (i + 0.5) / n), m))));
    // The last metre into a corner always looks across another boundary, so the run carries on into it.
    const beds: Metres[][] = [];
    for (let i = 0; i < n; i++) {
      if (!clear[i]) continue;
      let j = i;
      while (j + 1 < n && clear[j + 1]) j++;
      const reach = Math.ceil(clearM);
      const from = i <= reach && Array.from({ length: i }, (_, k) => lot.isOpen(inward(midway([a, b], (k + 0.5) / n), 0.5))).every(Boolean) ? 0 : i;
      const to = n - 1 - j <= reach && Array.from({ length: n - 1 - j }, (_, k) => lot.isOpen(inward(midway([a, b], (j + 1.5 + k) / n), 0.5))).every(Boolean) ? n : j + 1;
      const [p, q] = [midway([a, b], from / n), midway([a, b], to / n)];
      if (((to - from) / n) * lengthM >= LEAST_BED_M) beds.push([p, q, inward(q, deepM), inward(p, deepM)]);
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
  /** Every tree kept on the lot, counted or not. */
  standing: Tree[];
  edges: ParcelEdge[];
  doors: Position[];
  easements: Position[][];
  /** Null where there is no figure. */
  canopyNeedM2: number | null;
}

export const GARDEN_STYLES = {
  lawn: { label: 'Lawn and borders', about: 'Open lawn with planting along the boundaries' },
  woodland: { label: 'Woodland', about: 'Planting and trees throughout, around a clearing' },
  terrace: { label: 'Terrace garden', about: 'Paved terrace behind the building, lawn and deep beds' },
  rows: { label: 'Tree-lined edges', about: 'Small trees in rows along the boundaries, lawn inside' },
} as const;
export type GardenStyle = keyof typeof GARDEN_STYLES;

/** A terrace along the wall furthest from the street that has open ground beyond it, clear of trunks already there. */
function terraceIn(lot: Lot, walls: Segment[], trunks: Metres[], frontM: number, fromStreet: (p: Metres) => number): Metres[] | null {
  let best: { ring: Metres[]; score: number } | null = null;
  for (const [a, b] of walls) {
    const lengthM = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (lengthM < LEAST_TERRACE_M) continue;
    for (const side of [1, -1]) {
      const out = (p: Metres, m: number): Metres => [p[0] - ((b[1] - a[1]) / lengthM) * side * m, p[1] + ((b[0] - a[0]) / lengthM) * side * m];
      const clear = [0.05, 0.25, 0.5, 0.75, 0.95].every((t) => [0.3, TERRACE_M / 2, TERRACE_M, TERRACE_M + BED_PASS_M].every((m) => lot.isOpen(out(midway([a, b], t), m))));
      const middle = fromStreet(out(midway([a, b], 0.5), TERRACE_M / 2));
      const ring = [a, b, out(b, TERRACE_M), out(a, TERRACE_M)];
      if (!clear || middle < frontM || trunks.some((t) => insideRing(t, ring))) continue;
      // With no street known, the longest wall.
      const score = Number.isFinite(middle) ? middle : lengthM;
      if (!best || score > best.score) best = { ring, score };
    }
  }
  return best && best.ring;
}

/** One way to lay out the open ground, with a path to each door and enough trees for the canopy. Null where the lot has no room for what makes this one different. */
export function suggestGrounds(q: ToSuggest, style: GardenStyle = 'lawn'): Grounds | null {
  const lot = lotIn(q);
  const lotM2 = openGroundM2(q.parcel, []);
  const streets = q.edges.filter((e) => e.street).map((e): Segment => [e.a, e.b]);
  const paths = q.doors.flatMap((d) => pathFrom(lot, lot.at(d), streets) ?? []);
  const beds = style === 'woodland' ? [] : bedsIn(lot, q.edges, style === 'terrace' ? DEEP_BED_M : BED_M);
  const area = (kind: GroundKind) => (ring: Metres[]): GroundArea => ({ kind, ring: (signedAreaM(ring) < 0 ? [...ring].reverse() : ring).map(lot.unproject) });
  const whole = lot.polygons.map(([outer]) => outer.slice(0, -1));

  // Trees go where each covers the most new ground, the first of them in the front garden.
  const { cells, open, cellM, within } = gridOf(lot, lotM2);
  const need = ((q.canopyNeedM2 ?? USUAL_CANOPY * lotM2) * OVER * (style === 'woodland' ? WOODLAND_TIMES : 1)) / cellM ** 2;
  const covered = new Uint8Array(cells.length);
  let total = 0;
  const shade = ({ at, radiusM }: Crown) =>
    within(at, radiusM).forEach((i) => {
      if (covered[i]) return;
      covered[i] = 1;
      total++;
    });
  crownsOf(lot, [], q.existing).forEach(shade);
  const standing = crownsOf(lot, [], q.standing);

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
  const terrace = style === 'terrace' ? terraceIn(lot, walls, standing.map((c) => c.at), frontM, (p) => least(p, streets)) : null;
  if (style === 'terrace' && !terrace) return null;
  // The middle of the biggest open space behind the front garden.
  const room = (s: (typeof spots)[number]) => Math.min(s.wallM, s.edgeM);
  const middle = style === 'woodland' ? spots.filter((s) => s.streetM >= frontM).reduce<(typeof spots)[number] | null>((all, s) => (all && room(all) >= room(s) ? all : s), null) : null;
  const clearingM = middle ? room(middle) * 0.6 : 0;
  const clearing = middle && clearingM * 2 >= LEAST_CLEARING_M ? Array.from({ length: 24 }, (_, i): Metres => [middle.at[0] + clearingM * Math.cos((i * Math.PI) / 12), middle.at[1] + clearingM * Math.sin((i * Math.PI) / 12)]) : null;
  const areas = [
    ...whole.map(area(style === 'woodland' ? 'planting' : 'lawn')),
    ...beds.map(area('planting')),
    ...(clearing ? [area('lawn')(clearing)] : []),
    ...(terrace ? [area('paving')(terrace)] : []),
    ...paths.map((p) => area('paving')(p.ring)),
  ];
  const placed: Crown[] = [...standing];
  const trees: PlantedTree[] = [];
  /** The crown clears the walls and its neighbours. It may reach a little over the boundary. */
  const fits = (s: Omit<(typeof spots)[number], 'streetM'>, radiusM: number) =>
    s.wallM >= radiusM && s.edgeM >= radiusM / 2 && !(terrace && insideRing(s.at, terrace)) && !(clearing && middle && Math.hypot(s.at[0] - middle.at[0], s.at[1] - middle.at[1]) < clearingM + radiusM * 0.6) && !placed.some((t) => Math.hypot(s.at[0] - t.at[0], s.at[1] - t.at[1]) < (radiusM + t.radiusM) * 0.9);
  const put = (at: Metres, size: TreeSize) => {
    const crown = { at, radiusM: TREE_SIZES[size].canopyM / 2 };
    shade(crown);
    placed.push(crown);
    trees.push({ at: lot.unproject(at), size });
  };
  // A spot's gain only ever falls, so its last one says whether it is worth counting again.
  const gains = { small: spots.map(() => Infinity), medium: spots.map(() => Infinity), large: spots.map(() => Infinity) };
  const plant = (size: TreeSize, front: boolean): boolean => {
    const radiusM = TREE_SIZES[size].canopyM / 2;
    let best: { at: Metres; gain: number } | null = null;
    for (const [k, s] of spots.entries()) {
      if ((best && gains[size][k] <= best.gain) || (front && s.streetM >= frontM) || !fits(s, radiusM)) continue;
      const gain = within(s.at, radiusM).reduce((n, i) => n + 1 - covered[i], 0);
      gains[size][k] = gain;
      if (!best || gain > best.gain) best = { at: s.at, gain };
    }
    if (!best) return false;
    put(best.at, size);
    return true;
  };
  if (style === 'rows') {
    const radiusM = TREE_SIZES.small.canopyM / 2;
    for (const { a, b, street, lengthM } of q.edges) {
      if (street) continue;
      const left: Metres = [-(b[1] - a[1]) / lengthM, (b[0] - a[0]) / lengthM];
      const n = Math.floor((lengthM - 2 * ROW_IN_M) / ROW_EVERY_M + 1e-6);
      for (let i = 0; i <= n && trees.length < MOST_TREES; i++) {
        const along = midway([a, b], (lengthM / 2 + (i - n / 2) * ROW_EVERY_M) / lengthM);
        const at = [1, -1].map((side): Metres => [along[0] + left[0] * side * ROW_IN_M, along[1] + left[1] * side * ROW_IN_M]).find(lot.isOpen);
        if (!at || least(at, easements) < EASEMENT_CLEAR_M || least(at, paths.map((p) => p.line)) < PATH_M / 2 + PATH_CLEAR_M) continue;
        if (fits({ at, wallM: least(at, walls), edgeM: least(at, boundary) }, radiusM)) put(at, 'small');
      }
    }
    if (trees.length < 3) return null;
  }
  const sizes: TreeSize[] = lotM2 <= LARGE_LOT_M2 ? ['medium', 'small'] : ['large', 'medium', 'small'];
  if (streets.length) sizes.some((size) => plant(size, true));
  for (const size of sizes) while (total < need && trees.length < MOST_TREES && plant(size, false));
  return { areas, trees };
}

export interface GardenIdea {
  style: GardenStyle;
  grounds: Grounds;
  figures: GroundFigures;
}

/** Every layout the lot has room for, each with its figures. */
export const gardenIdeas = (q: ToSuggest): GardenIdea[] =>
  (Object.keys(GARDEN_STYLES) as GardenStyle[]).flatMap((style) => {
    const grounds = suggestGrounds(q, style);
    return grounds ? [{ style, grounds, figures: groundFigures(q, grounds) }] : [];
  });
