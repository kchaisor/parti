import type { PolygonGeometry, Position } from '../geo';
import type { BuildingKind } from './buildingTypes';
import { topOf, usualHeight, type FloorHeights } from './floors';
import { parcelCentre, pointSegmentDistance, polygonAreaM2, segmentDistance } from './measure';
import { cutoutsOf, pierced, type Opening } from './openings';
import { plateDepthM } from './plateDepth';
import { localProjector, type Metres } from './projection';
import {
  BOUNDARY_WALL,
  LIVING_WIDTH,
  MID_RISE_BUILDING_GAP_M,
  MID_RISE_STREET,
  ROOM_CLAUSE,
  ROOM_DEPTH,
  SIDE_SETBACKS,
  SLOPE_ALLOWANCE_M,
  SOUTH_WITHIN_DEG,
  STREET_MATCH_NEIGHBOUR_MAX_M,
  baseZone,
  clauseUrl,
  codeFor,
  heightLimit,
  maxCoverage,
  type Code,
  type HeightLimit,
} from './standards';
import { nearestGap } from './placing';
import type { ParcelEdge } from './streetEdge';

/** check: Parti can't tell from what it knows, so a person has to. */
export type CheckStatus = 'meets' | 'over' | 'check';

export interface StandardCheck {
  id: 'height' | 'street' | 'sides' | 'coverage' | 'apart' | 'plate';
  label: string;
  status: CheckStatus;
  detail: string;
  sourceUrl: string;
}

/** Part of the building with its own outline and height. A plain building is one. Where floors step back, each tier is one, measured from the ground. */
export interface CheckBlock {
  ring: Position[];
  storeys: number;
  heights: FloorHeights;
  /** The lowest floor with this outline. Left out, the ground floor. */
  from?: number;
  /** How far a sloped roof rises above the top floor, and how far the outside walls rise with it. */
  riseM?: number;
  wallM?: number;
  /** How far the ground at its walls falls below the ground floor. Limits are measured from the ground. */
  dropM?: number;
}

/** Another building on the same lot. */
export interface OtherBuilding {
  ring: Position[];
  footprintM2: number;
}

export interface StandardsInput {
  kind: BuildingKind;
  /** null while the zone is loading or its lookup failed. */
  zones: string[] | null;
  parcel: PolygonGeometry;
  edges: ParcelEdge[];
  /** How high the stairs and lifts reach above the ground, where they rise above the roof. */
  coreTopM?: number;
  blocks: CheckBlock[];
  /** The whole building's outline. Walls between blocks are inside it. */
  outline: Position[];
  /** Courtyards and notches cut through it. */
  openings?: readonly Opening[];
  /** Ground covered, after any trim. null while the outline is still open. */
  footprintM2: number | null;
  within: boolean;
  others?: OtherBuilding[];
}

export type StandardsResult = { state: 'no-zone' } | { state: 'no-code'; reason: string; checks: StandardCheck[] } | { state: 'checked'; code: Code; checks: StandardCheck[] };

/** Rounding only. Vicmap boundaries are far less exact than this. */
export const EPS_M = 0.05;
const m1 = (v: number) => `${v.toFixed(1)} m`;
const pct = (v: number) => `${Math.round(v * 100)}%`;

export function parcelAreaM2(parcel: PolygonGeometry): number {
  const polygons = parcel.type === 'Polygon' ? [parcel.coordinates as number[][][]] : (parcel.coordinates as number[][][][]);
  return polygons.reduce((sum, [outer, ...holes]) => sum + polygonAreaM2(outer as Position[]) - holes.reduce((h, r) => h + polygonAreaM2(r as Position[]), 0), 0);
}

const heightOf = (b: CheckBlock) => topOf(b.heights, b.storeys) + (b.dropM ?? 0);

function heightCheck(blocks: CheckBlock[], limit: HeightLimit, coreTopM = 0): StandardCheck {
  const h = Math.max(...blocks.map((b) => heightOf(b) + (b.riseM ?? 0)));
  const n = Math.max(...blocks.map((b) => b.storeys));
  const topM = limit.maxM ?? limit.m;
  const drop = Math.max(...blocks.map((b) => b.dropM ?? 0));
  const topStoreys = limit.maxStoreys ?? limit.storeys;
  const cap = (m: number, s: number | null) => (s === null ? m1(m) : `${m1(m)} and ${s} storeys`);
  const now = `${m1(h)}${drop >= EPS_M ? ' above the lowest ground' : ''}, ${n} ${n === 1 ? 'storey' : 'storeys'}`;
  const base = { id: 'height' as const, label: 'Height', sourceUrl: clauseUrl(limit.clause) };
  // Building height runs to "the roof or parapet at any point" (Clause 73.01), and nothing there leaves out stairs and lifts.
  const coresM = coreTopM && coreTopM + drop;
  const cores = h <= limit.m + EPS_M && coresM > limit.m + EPS_M;
  if (cores && (limit.storeys === null || n <= limit.storeys))
    return { ...base, status: 'check', detail: `${now} to the main roof. Stairs and lifts rise to about ${m1(coresM)}, over the ${m1(limit.m)} limit. Ask the council whether they count.` };
  if (h <= limit.m + EPS_M && (limit.storeys === null || n <= limit.storeys)) return { ...base, status: 'meets', detail: `${now}. The limit is ${cap(limit.m, limit.storeys)}.` };
  if (topStoreys !== null && n > topStoreys) return { ...base, status: 'over', detail: `${now}. The limit is ${cap(topM, topStoreys)}.` };
  if (limit.advisory) return { ...base, status: 'check', detail: `${now}. The zone says it should be no more than ${m1(limit.m)}.` };
  if (h > topM + SLOPE_ALLOWANCE_M + EPS_M) return { ...base, status: 'over', detail: `${now}. The limit is ${cap(topM, topStoreys)}.` };
  if (h > topM + EPS_M) return { ...base, status: 'check', detail: `${now}. The limit is ${cap(topM, topStoreys)}, or ${m1(topM + SLOPE_ALLOWANCE_M)} on sloping land.` };
  return { ...base, status: 'check', detail: `${now}. The limit is ${cap(limit.m, limit.storeys)} or ${cap(topM, topStoreys)}, depending on the zone's schedule.` };
}

export type Wall = [Metres, Metres];
interface Placed {
  walls: Wall[];
  heightM: number;
  /** With the part of the wall that rises into a sloped roof. */
  gableM: number;
  onGround: boolean;
}

const distanceTo = (walls: Wall[], e: ParcelEdge) => Math.min(...walls.map((w) => segmentDistance(w, [e.a, e.b])));

function streetCheck(code: Code, blocks: Placed[], streets: ParcelEdge[]): StandardCheck {
  const d = Math.min(...streets.flatMap((e) => blocks.map((b) => distanceTo(b.walls, e))));
  const base = { id: 'street' as const, label: 'Street setback', sourceUrl: clauseUrl(`${code.clause}.02`) };
  if (code.clause === '57') {
    const { frontM, sideStreetM } = MID_RISE_STREET;
    if (d >= frontM - EPS_M) return { ...base, status: 'meets', detail: `${m1(d)}. It needs ${m1(frontM)}.` };
    if (d < sideStreetM - EPS_M || streets.every((e) => sameWay(e, streets[0]))) return { ...base, status: 'over', detail: `${m1(d)}. It needs ${m1(frontM)}, or ${m1(sideStreetM)} from a side street.` };
    return { ...base, status: 'check', detail: `${m1(d)}. That is enough from a side street, but the front needs ${m1(frontM)}.` };
  }
  if (d >= STREET_MATCH_NEIGHBOUR_MAX_M - EPS_M) return { ...base, status: 'meets', detail: `${m1(d)}. It never needs more than ${m1(STREET_MATCH_NEIGHBOUR_MAX_M)}.` };
  return { ...base, status: 'check', detail: `${m1(d)}. It should match the neighbours' front walls, up to ${m1(STREET_MATCH_NEIGHBOUR_MAX_M)}. Parti can't see those.` };
}

/** On a corner lot the streets face different ways. */
export const sameWay = (a: ParcelEdge, b: ParcelEdge) => {
  const d = Math.abs(a.facingDeg - b.facingDeg) % 360;
  return Math.min(d, 360 - d) <= 45;
};

/** How much of the walls runs along this boundary, on or within 200 mm of it. */
export function lengthOnBoundary(walls: Wall[], e: ParcelEdge): number {
  const edge: Wall = [e.a, e.b];
  return walls
    .filter(([p, q]) => pointSegmentDistance(p, edge) <= BOUNDARY_WALL.withinM + EPS_M && pointSegmentDistance(q, edge) <= BOUNDARY_WALL.withinM + EPS_M)
    .reduce((sum, [p, q]) => sum + Math.hypot(q[0] - p[0], q[1] - p[1]), 0);
}

export const facesSouth = (e: ParcelEdge) => Math.abs(e.facingDeg - 180) <= SOUTH_WITHIN_DEG;

export const boundaryWallAllowedM = (e: ParcelEdge) => BOUNDARY_WALL.freeLengthM + BOUNDARY_WALL.extraShare * Math.max(0, e.lengthM - BOUNDARY_WALL.freeLengthM);

function sidesCheck(code: Code, blocks: Placed[], sides: ParcelEdge[]): StandardCheck {
  const base = { id: 'sides' as const, label: 'Side and rear setbacks', sourceUrl: clauseUrl(`${code.clause}.02`) };
  const { withinM, maxHeightM } = BOUNDARY_WALL;
  const near = sides.flatMap((edge) => blocks.map((b) => ({ edge, block: b, d: distanceTo(b.walls, edge) })));
  const onBoundary = near.filter((n) => n.d <= withinM + EPS_M);
  const tooHigh = onBoundary.find((n) => n.block.heightM > maxHeightM + EPS_M);
  if (tooHigh) return { ...base, status: 'over', detail: `A wall on the boundary is ${m1(tooHigh.block.heightM)} high. It can be ${m1(maxHeightM)} there.` };
  for (const edge of new Set(onBoundary.map((n) => n.edge))) {
    const length = lengthOnBoundary(blocks.filter((b) => b.onGround).flatMap((b) => b.walls), edge);
    const allowed = boundaryWallAllowedM(edge);
    if (length > allowed + EPS_M) return { ...base, status: 'over', detail: `${m1(length)} of wall is on one boundary. It can be ${m1(allowed)}, unless the neighbour's wall there is longer.` };
  }
  const setBack = near.filter((n) => !onBoundary.includes(n));
  const options = SIDE_SETBACKS[code.clause].map((rule) =>
    setBack.map((n) => ({ ...n, need: rule.needM(n.block.heightM, facesSouth(n.edge)) })).reduce<{ d: number; need: number } | null>((worst, n) => (worst === null || n.d - n.need < worst.d - worst.need ? n : worst), null),
  );
  const best = options.reduce((a, b) => (a && b && b.d - b.need > a.d - a.need ? b : a), options[0] ?? null);
  if (!best) return { ...base, status: 'meets', detail: `Walls on the boundary are under ${m1(maxHeightM)} high.` };
  const meets = best.d >= best.need - EPS_M;
  return { ...base, status: meets ? 'meets' : 'over', detail: `${m1(best.d)} at the tightest boundary. It needs ${m1(best.need)} at this height.` };
}

/** Measured to the eaves. A wall that rises higher under a sloped roof may need more, and Parti doesn't check that wall by wall. */
function sidesWithRoof(code: Code, blocks: Placed[], sides: ParcelEdge[]): StandardCheck {
  const atEaves = sidesCheck(code, blocks, sides);
  if (atEaves.status !== 'meets' || blocks.every((b) => b.gableM <= b.heightM + EPS_M)) return atEaves;
  if (sidesCheck(code, blocks.map((b) => ({ ...b, heightM: b.gableM })), sides).status === 'meets') return atEaves;
  return { ...atEaves, status: 'check', detail: `${atEaves.detail} That is to the eaves. The sloped roof takes some walls up to ${m1(Math.max(...blocks.map((b) => b.gableM)))}, which could need more.` };
}

function plateCheck(clause: string, pieces: Metres[][], floorHeightM: number): StandardCheck {
  const depth = Math.max(0, ...pieces.map(plateDepthM));
  const room = floorHeightM > ROOM_DEPTH.openPlanCeilingM ? ROOM_DEPTH.openPlanM : ROOM_DEPTH.timesCeiling * floorHeightM;
  const base = { id: 'plate' as const, label: 'Floor plate', sourceUrl: clauseUrl(clause) };
  const { oneBedM, twoBedM } = LIVING_WIDTH;
  const now = `${m1(depth)} across at the deepest`;
  if (depth < oneBedM - EPS_M) return { ...base, status: 'over', detail: `${now}. A living room needs ${m1(oneBedM)} clear, before walls.` };
  if (depth < twoBedM - EPS_M) return { ...base, status: 'check', detail: `${now}. A living room for 2 or more bedrooms needs ${m1(twoBedM)} clear, before walls.` };
  if (depth > 2 * room + EPS_M) return { ...base, status: 'check', detail: `${now}. Rooms reach at most ${m1(room)} from a window, so the middle only suits corridors, lifts and storage.` };
  return { ...base, status: 'meets', detail: `${now}. Every spot is within ${m1(room)} of an outside wall.` };
}

export function checkStandards(input: StandardsInput): StandardsResult {
  if (input.zones === null) return { state: 'no-zone' };
  const { kind, blocks, parcel, edges, others = [] } = input;
  const zones = [...new Set(input.zones.map(baseZone))];
  if (zones.length !== 1) return { state: 'no-code', reason: zones.length ? `This lot is in more than one zone (${zones.join(', ')}). Check each by hand.` : 'No zone was returned for this lot.', checks: [] };
  const [zone] = zones;
  const lotM2 = parcelAreaM2(parcel);
  const storeys = Math.max(...blocks.map((b) => b.storeys));
  const code = codeFor(kind, storeys, zone, lotM2);
  const limit = heightLimit(zone, code, lotM2);
  const closed = input.footprintM2 !== null;
  const checks: StandardCheck[] = closed && limit ? [heightCheck(blocks, limit, input.coreTopM)] : [];
  if (!code) {
    const what = { house: 'houses', townhouses: `${storeys}-storey townhouses`, apartments: `${storeys}-storey apartments` }[kind];
    return { state: 'no-code', reason: `Parti has no code for ${what} in ${zone}.`, checks };
  }

  const { project } = localProjector(parcelCentre(parcel));
  const rings = blocks.map((b) => b.ring.map(project));
  const placed = rings.map((ring, i): Placed => ({
    heightM: heightOf(blocks[i]),
    gableM: heightOf(blocks[i]) + (blocks[i].wallM ?? 0),
    onGround: (blocks[i].from ?? 1) === 1,
    walls: (closed ? ring : ring.slice(0, -1)).map((p, k): Wall => [p, ring[(k + 1) % ring.length]]),
  }));
  if (SIDE_SETBACKS[code.clause].length && placed.every((b) => b.walls.length)) {
    const streets = edges.filter((e) => e.street);
    const sides = edges.filter((e) => !e.street);
    const setbacks = { id: 'sides' as const, label: 'Setbacks', status: 'check' as const, sourceUrl: clauseUrl(`${code.clause}.02`) };
    if (!input.within) checks.push({ ...setbacks, detail: 'The outline crosses the boundary, so setbacks are not checked.' });
    else if (!streets.length || !sides.length) checks.push({ ...setbacks, detail: "Parti can't tell which boundary is the street here, so setbacks are not checked." });
    else checks.push(streetCheck(code, placed, streets), sidesWithRoof(code, placed, sides));
  }
  const cover = maxCoverage(zone, code);
  if (cover !== null && input.footprintM2 !== null) {
    const share = (input.footprintM2 + others.reduce((sum, o) => sum + o.footprintM2, 0)) / lotM2;
    checks.push({
      id: 'coverage',
      label: 'Site coverage',
      status: share <= cover + 0.0005 ? 'meets' : 'over',
      detail: `${pct(share)} of the lot${others.length ? ', all buildings together' : ''}. The limit is ${pct(cover)}, or ${Math.floor(cover * lotM2).toLocaleString('en-AU')} m².`,
      sourceUrl: clauseUrl(`${code.clause}.02`),
    });
  }
  const gap = closed && code.clause === '57' ? nearestGap(input.outline, others.map((o) => o.ring)) : null;
  if (gap) {
    checks.push({
      id: 'apart',
      label: 'Between buildings',
      status: gap.m >= MID_RISE_BUILDING_GAP_M - EPS_M ? 'meets' : 'check',
      detail: `${m1(gap.m)}. It needs ${m1(MID_RISE_BUILDING_GAP_M)} where a main window or balcony looks across.`,
      sourceUrl: clauseUrl('57.02'),
    });
  }
  const roomClause = ROOM_CLAUSE[code.clause];
  if (closed && roomClause) checks.push(plateCheck(roomClause, pierced(input.outline, cutoutsOf(input.outline, input.openings)).map((r) => r.map(project)), Math.min(...blocks.map((b) => usualHeight(b.heights)))));
  return { state: 'checked', code, checks };
}

/** "Misses: height. Check by hand: street setback." */
export function standardsSummary(result: StandardsResult): string {
  if (result.state === 'no-zone') return 'Waiting for the zone.';
  const named = (status: CheckStatus) => result.checks.filter((c) => c.status === status).map((c) => c.label.toLowerCase());
  const over = named('over');
  const check = named('check');
  const parts = [...(over.length ? [`Misses: ${over.join(', ')}.`] : []), ...(check.length ? [`Check by hand: ${check.join(', ')}.`] : [])];
  if (result.state === 'no-code') return [result.reason, ...parts].join(' ');
  return parts.length ? parts.join(' ') : 'Meets the figures Parti can check.';
}
