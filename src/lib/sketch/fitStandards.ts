import type { PolygonGeometry, Position } from '../geo';
import { blocksOf, isSplit, mapStoreys, maxStoreys, type Split } from './blocks';
import type { DropUnder } from './levels';
import type { BuildingKind } from './buildingTypes';
import { footprintOf, insideRing, joinedFootprint, selfIntersects, signedAreaM } from './clip';
import { measureSketch, parcelCentre, pointSegmentDistance, polygonAreaM2, segmentDistance } from './measure';
import { builtAreaM2, cutoutsOf, pierced, type Opening } from './openings';
import { plateDepthM } from './plateDepth';
import { topOf, type FloorHeights } from './floors';
import { floorsOf, steppedInM, tiersOf, type StepBack } from './stepBacks';
import { localProjector, type Metres } from './projection';
import { hidingRiseM, roofRuleAt, roofsOver, type RoofRule } from './roofs';
import { outersOf, pushPullEdge } from './pushPull';
import {
  EPS_M,
  boundaryWallAllowedM,
  checkStandards,
  facesSouth,
  lengthOnBoundary,
  parcelAreaM2,
  sameWay,
  type OtherBuilding,
  type StandardsResult,
  type Wall,
} from './standardChecks';
import { BOUNDARY_WALL, LIVING_WIDTH, MID_RISE_STREET, SIDE_SETBACKS, baseZone, codeFor, heightLimit, maxCoverage, type SideSetback } from './standards';
import type { ParcelEdge } from './streetEdge';
import { MIN_OUTLINE_AREA_M2, MIN_PUSH_PULL_EDGE_M } from './tolerances';

/** The parts of a building that Fit may change. */
export interface FittedForm {
  ring: Position[];
  /** The tallest block. */
  storeys: number;
  split?: Split;
}

export interface FitLot {
  kind: BuildingKind;
  zones: string[] | null;
  parcel: PolygonGeometry;
  edges: ParcelEdge[];
  heights: FloorHeights;
  /** Fit keeps these as they are. */
  steps?: StepBack[];
  roofs?: RoofRule[];
  openings?: Opening[];
  /** How far the stairs and lifts rise above the top floor, where there are any. A faceted roof goes over them. */
  coreRiseM?: number;
  trim: boolean;
  others?: OtherBuilding[];
  /** Left out, the ground is flat. */
  dropUnder?: DropUnder;
  /** Each block stands on a level of its own. */
  stepped?: true;
}

export type FitPlan = { kind: 'fit'; form: FittedForm; summary: string } | { kind: 'cannot'; reason: string };

/** Pulls land this far past the figure, so rounding can't leave a wall just short. */
const MARGIN_M = 0.01;
const SHORT_M = 0.005;
const MAX_PULLS = 80;
/** Just inside the boundary, where no setback figure applies. */
const INSIDE_M = 0.02;
/** A wall faces a boundary when their outward directions agree at least this much (cosine). */
const FACING_COS = 0.3;
const CONVEX_TOLERANCE_M = 0.3;

const blocksIn = (f: FittedForm) => blocksOf(f.ring, f.split ?? { storeys: f.storeys });
const tiersIn = (f: FittedForm, lot: FitLot) => tiersOf(f.ring, f.split ?? { storeys: f.storeys }, lot.steps);
const wallsOf = (ring: Metres[]) => ring.map((p, i): Wall => [p, ring[(i + 1) % ring.length]]);
const dot = (a: Metres, b: Metres) => a[0] * b[0] + a[1] * b[1];

export function checkForm(form: FittedForm, lot: FitLot): StandardsResult {
  const footprint = joinedFootprint(pierced(form.ring, cutoutsOf(form.ring, lot.openings)).map((r) => footprintOf(r, lot.parcel, lot.trim)));
  const tiers = tiersIn(form, lot);
  const roofs = roofsOver(tiers, footprint.kind === 'ok' && footprint.trimmed ? [] : lot.roofs, form.ring);
  // The apartments are not laid out again for every try, so a core could be under any faceted roof, even against a wall.
  const over = (path: string, m: number | undefined) => {
    const rule = roofRuleAt(lot.roofs, path);
    return m !== undefined && lot.coreRiseM && rule.form === 'faceted' ? Math.max(m, hidingRiseM(rule, lot.coreRiseM)) : m;
  };
  return checkStandards({
    ...lot,
    blocks: tiers.map((t, i) => ({ ...t, dropM: lot.dropUnder?.({ ...form, stepped: lot.stepped }, t), heights: lot.heights, riseM: over(t.path, roofs[i]?.riseM), wallM: over(t.path, roofs[i]?.wallM) })),
    outline: form.ring,
    footprintM2: footprint.kind === 'ok' ? footprint.areaM2 : 0,
    within: !!measureSketch(form.ring, true, lot.parcel)?.within,
  });
}

function withStoreys(form: FittedForm, change: (n: number) => number, path = ''): FittedForm {
  if (!isSplit(form.split)) return { ...form, storeys: change(form.storeys) };
  const split = mapStoreys(form.split, change, path);
  return { ...form, split, storeys: maxStoreys(blocksOf(form.ring, split)) };
}

const outward = ([a, b]: Wall, turn: number): Metres => {
  const [x, y] = [b[0] - a[0], b[1] - a[1]];
  const len = Math.hypot(x, y) || 1;
  return [(turn * y) / len, (-turn * x) / len];
};

const edgeOut = (e: ParcelEdge): Metres => {
  const rad = (e.facingDeg * Math.PI) / 180;
  return [Math.sin(rad), Math.cos(rad)];
};

interface Ground {
  project: (p: Position) => Metres;
  unproject: (m: Metres) => Position;
  outers: Metres[][];
  convex: boolean;
}

function groundOf({ parcel, edges }: FitLot): Ground {
  const { project, unproject } = localProjector(parcelCentre(parcel));
  const outers = outersOf(parcel, project);
  const beyond = (p: Metres, e: ParcelEdge) => dot([p[0] - e.a[0], p[1] - e.a[1]], edgeOut(e));
  const convex = outers.length === 1 && outers[0].every((p) => edges.every((e) => beyond(p, e) <= CONVEX_TOLERANCE_M));
  return { project, unproject, outers, convex };
}

/** Metres from a wall to a boundary. Negative when the wall is past it. */
function clearance(wall: Wall, e: ParcelEdge, ground: Ground): number {
  const out = edgeOut(e);
  const past = wall.filter((p) => !ground.outers.some((o) => insideRing(p, o))).map((p) => dot([p[0] - e.a[0], p[1] - e.a[1]], out));
  const worst = Math.max(0, ...past);
  return worst > 0 ? -worst : segmentDistance(wall, [e.a, e.b]);
}

/** Cuts the outline square along a boundary. For steps and curves, where one wall can't simply slide back. */
function sliceBack(ring: Position[], e: ParcelEdge, needM: number, ground: Ground): Position[] | null {
  const out = edgeOut(e);
  const over = (p: Metres) => dot([p[0] - e.a[0], p[1] - e.a[1]], out) + needM;
  const m = ring.map(ground.project);
  const cut = m.flatMap((p, i): Metres[] => {
    const q = m[(i + 1) % m.length];
    const [dp, dq] = [over(p), over(q)];
    const t = dp / (dp - dq);
    const cross: Metres[] = dp > 0 !== dq > 0 ? [[p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]] : [];
    return dp <= 0 ? [p, ...cross] : cross;
  });
  const apart = cut.filter((p, i) => {
    const q = cut[(i + 1) % cut.length];
    return Math.hypot(q[0] - p[0], q[1] - p[1]) >= MIN_PUSH_PULL_EDGE_M;
  });
  if (apart.length < 3 || Math.abs(signedAreaM(apart)) < MIN_OUTLINE_AREA_M2 || selfIntersects(apart)) return null;
  return apart.map(ground.unproject);
}

/** The drawn wall that an upper wall steps back from, or -1. Pulling it moves both. */
function wallBelow(outline: Wall[], wall: Wall, { from, turn }: { from: number; turn: number }, steps: StepBack[] | undefined): number {
  const out = outward(wall, turn);
  const inM = steppedInM(steps, from, [-out[1], out[0]]);
  const middle: Metres = [(wall[0][0] + wall[1][0]) / 2 + out[0] * inM, (wall[0][1] + wall[1][1]) / 2 + out[1] * inM];
  return outline.findIndex((w) => Math.abs(dot(outward(w, 1), out)) > 0.999 && pointSegmentDistance(middle, w) <= EPS_M);
}

/** Metres each boundary needs from a wall this high. null: Parti has no figure for that boundary here. */
type Need = (e: ParcelEdge, heightM: number) => number | null;

function pullToSetbacks(start: FittedForm, lot: FitLot, ground: Ground, need: Need): FittedForm | null {
  let form = start;
  for (let k = 0; k < MAX_PULLS; k++) {
    const m = form.ring.map(ground.project);
    const outline = wallsOf(m);
    const blocks = tiersIn(form, lot).map((b) => {
      const ring = b.ring.map(ground.project);
      return { path: b.path, from: b.from, storeys: b.storeys, heightM: topOf(lot.heights, b.storeys) + (lot.dropUnder?.({ ...form, stepped: lot.stepped }, b) ?? 0), walls: wallsOf(ring), turn: Math.sign(signedAreaM(ring)) };
    });
    const allWalls = blocks.filter((b) => b.from === 1).flatMap((b) => b.walls);
    let worst: { e: ParcelEdge; block: (typeof blocks)[number]; wall: Wall; cos: number; needM: number; shortM: number } | null = null;
    for (const e of lot.edges) {
      const longOnBoundary = lengthOnBoundary(allWalls, e) > boundaryWallAllowedM(e) + EPS_M;
      for (const block of blocks) {
        const needM = need(e, block.heightM);
        if (needM === null) continue;
        const near = block.walls.map((wall) => ({ wall, d: clearance(wall, e, ground), cos: dot(outward(wall, block.turn), edgeOut(e)) }));
        const d = Math.min(...near.map((n) => n.d));
        const allowedOnBoundary = !e.street && d >= 0 && d <= BOUNDARY_WALL.withinM + EPS_M && block.heightM <= BOUNDARY_WALL.maxHeightM + EPS_M && !longOnBoundary;
        if (allowedOnBoundary || needM - d <= SHORT_M) continue;
        const facing = near.filter((n) => n.cos > FACING_COS && needM - n.d > SHORT_M).sort((a, b) => a.d - b.d || b.cos - a.cos)[0];
        if (!facing) return null;
        const shortM = needM - facing.d;
        if (!worst || shortM > worst.shortM) worst = { e, block, wall: facing.wall, cos: facing.cos, needM, shortM };
      }
    }
    if (!worst) return form;
    const { e, block, wall, cos, needM, shortM } = worst;
    const onWall = outline.findIndex((w) => wall.every((p) => pointSegmentDistance(p, w) <= EPS_M));
    const i = onWall < 0 && block.from > 1 ? wallBelow(outline, wall, block, lot.steps) : onWall;
    if (i < 0) {
      // The wall stands above a lower block, so pulling the outline can't move it.
      if (block.storeys <= 1) return null;
      form = withStoreys(form, (n) => n - 1, block.path);
      continue;
    }
    const pullM = (shortM + MARGIN_M) / cos;
    const pulled = pushPullEdge(form.ring, i, -pullM, null);
    const ring = pulled?.clamped === 'none' ? pulled.ring : ground.convex ? sliceBack(form.ring, e, needM + MARGIN_M, ground) : null;
    if (!ring) return null;
    form = { ...form, ring };
  }
  return null;
}

/** Pulls the rear wall in until the building covers no more than `limitM2`, then the other walls if that isn't enough. */
function pullToCoverage(form: FittedForm, limitM2: number, street: ParcelEdge | null, ground: Ground, openings: Opening[] | undefined): FittedForm | null {
  let { ring } = form;
  const coveredM2 = (r: Position[]) => builtAreaM2(r, openings);
  const tried = new Set<number>();
  while (coveredM2(ring) > limitM2) {
    const m = ring.map(ground.project);
    const turn = Math.sign(signedAreaM(m));
    const order = wallsOf(m)
      .map((w, i) => ({ i, lengthM: Math.hypot(w[1][0] - w[0][0], w[1][1] - w[0][1]), rear: street ? -dot(outward(w, turn), edgeOut(street)) : 0 }))
      .filter(({ i }) => !tried.has(i))
      .sort((a, b) => (Math.abs(b.rear - a.rear) > 0.1 ? b.rear - a.rear : b.lengthM - a.lengthM));
    if (!order.length) return null;
    const { i, lengthM } = order[0];
    tried.add(i);
    const pull = (t: number) => pushPullEdge(ring, i, -t, null)?.ring ?? ring;
    let [lo, hi] = [0, (2 * (coveredM2(ring) - limitM2)) / Math.max(lengthM, 1)];
    // Leave at least half the building's depth: the next wall takes the rest.
    const across = m.map((p) => dot(p, outward([m[i], m[(i + 1) % m.length]], turn)));
    hi = Math.min(hi, (Math.max(...across) - Math.min(...across)) / 2);
    if (coveredM2(pull(hi)) <= limitM2) {
      for (let k = 0; k < 40; k++) {
        const mid = (lo + hi) / 2;
        if (coveredM2(pull(mid)) <= limitM2) hi = mid;
        else lo = mid;
      }
    }
    ring = pull(hi);
  }
  return { ...form, ring };
}

const floorAreaM2 = (f: FittedForm, lot: FitLot) => tiersOf(f.ring, f.split ?? { storeys: f.storeys }, lot.steps, lot.openings).reduce((sum, t) => sum + polygonAreaM2(t.ring) * floorsOf(t), 0);
const m2 = (v: number) => `${Math.round(v).toLocaleString('en-AU')} m²`;

function summaryOf(before: FittedForm, after: FittedForm, openings: Opening[] | undefined): string {
  const parts: string[] = [];
  const old = blocksIn(before);
  if (old.length > 1) {
    const now = new Map(blocksIn(after).map((b) => [b.path, b.storeys]));
    const lowered = old.filter((b) => (now.get(b.path) ?? b.storeys) < b.storeys).length;
    const gone = old.filter((b) => !now.has(b.path)).length;
    if (lowered) parts.push(`lowers ${lowered} ${lowered === 1 ? 'block' : 'blocks'}`);
    if (gone) parts.push(`removes ${gone} ${gone === 1 ? 'block' : 'blocks'}`);
  } else if (after.storeys < before.storeys) parts.push(`${before.storeys} to ${after.storeys} ${after.storeys === 1 ? 'storey' : 'storeys'}`);
  const [a, b] = [builtAreaM2(before.ring, openings), builtAreaM2(after.ring, openings)];
  if (Math.round(a) !== Math.round(b)) parts.push(`footprint ${m2(a)} to ${m2(b)}`);
  const text = parts.join(', ') || 'nudges the walls in';
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}

/** What one tap of Fit would do. null when nothing misses that Fit could change. Only ever makes the building smaller. */
export function fitToStandards(start: FittedForm, lot: FitLot): FitPlan | null {
  const before = checkForm(start, lot);
  if (before.state === 'no-zone') return null;
  const missed = new Set(before.checks.filter((c) => c.status === 'over').map((c) => c.id));
  const thinBefore = missed.delete('plate');
  const crosses = !measureSketch(start.ring, true, lot.parcel)?.within;
  if (!missed.size && !(crosses && !lot.trim && before.state === 'checked')) return null;

  const zone = baseZone((lot.zones ?? [])[0] ?? '');
  const ground = groundOf(lot);
  if (crosses && !ground.convex) return { kind: 'cannot', reason: "Fit can't bring an outline back inside a lot this shape. Pull it inside first." };
  const lotM2 = parcelAreaM2(lot.parcel);
  const streets = lot.edges.filter((e) => e.street);
  const streetKnown = streets.length > 0 && streets.length < lot.edges.length;
  const longestStreet = streetKnown ? streets.reduce((a, b) => (b.lengthM > a.lengthM ? b : a)) : null;
  const othersM2 = (lot.others ?? []).reduce((sum, o) => sum + o.footprintM2, 0);
  const tallest = blocksIn(start).reduce((n, b) => Math.max(n, b.storeys), 1);

  for (let cap = tallest; cap >= 1; cap--) {
    const capped = cap === tallest ? start : withStoreys(start, (n) => Math.min(n, cap));
    const code = codeFor(lot.kind, cap, zone, lotM2);
    if (!code) continue;
    const limit = heightLimit(zone, code, lotM2);
    if (limit && !limit.advisory && (missed.has('height') || cap < tallest)) {
      const topStoreys = limit.maxStoreys ?? limit.storeys;
      if (topOf(lot.heights, cap) > (limit.maxM ?? limit.m) + EPS_M || (topStoreys !== null && cap > topStoreys)) continue;
    }

    const nearStreet = Math.min(...streets.flatMap((e) => wallsOf(capped.ring.map(ground.project)).map((w) => clearance(w, e, ground))));
    const corner = streets.some((e) => !sameWay(e, streets[0]));
    // From a side street 3 m is enough, but Parti can't tell which street is the side one.
    const midRiseStreetM = corner && nearStreet >= MID_RISE_STREET.sideStreetM - EPS_M ? MID_RISE_STREET.sideStreetM : MID_RISE_STREET.frontM;
    const needWith =
      (rule: SideSetback | null): Need =>
      (e, heightM) => {
        if (rule && streetKnown) {
          if (!e.street) return rule.needM(heightM, facesSouth(e));
          if (code.clause === '57') return midRiseStreetM;
        }
        return crosses ? INSIDE_M : null;
      };

    const rules: (SideSetback | null)[] = SIDE_SETBACKS[code.clause].length ? [...SIDE_SETBACKS[code.clause]] : [null];
    const cover = maxCoverage(zone, code);
    const fits = rules.flatMap((rule): FittedForm[] => {
      const inside = pullToSetbacks(capped, lot, ground, needWith(rule));
      const pulled = inside && cover !== null ? pullToCoverage(inside, cover * lotM2 - othersM2, longestStreet, ground, lot.openings) : inside;
      if (!pulled) return [];
      // Pulling a wall past a cut can drop the tallest block.
      const form = { ...pulled, storeys: maxStoreys(blocksIn(pulled)) };
      const after = checkForm(form, lot);
      if (after.state !== 'checked' || after.checks.some((c) => c.status === 'over' && !(c.id === 'plate' && thinBefore))) return [];
      if (!thinBefore && plateDepthM(form.ring.map(ground.project)) < LIVING_WIDTH.oneBedM - EPS_M) return [];
      if (!measureSketch(form.ring, true, lot.parcel)?.within) return [];
      return [form];
    });
    if (fits.length) {
      const form = fits.reduce((a, b) => (floorAreaM2(b, lot) > floorAreaM2(a, lot) ? b : a));
      return { kind: 'fit', form, summary: summaryOf(start, form, lot.openings) };
    }
  }
  return { kind: 'cannot', reason: "Fit can't meet these figures without making the building too small to use. Move or redraw it." };
}
