import { describe, expect, it } from 'vitest';
import type { PolygonGeometry, Position } from '../geo';
import type { Contour, SiteData, Tree } from '../site';
import { buildingOnEasement, easementsOn, isCanopyTree, roadsBeside, slopeOf, treesOn, treesUnder } from './siteFacts';
import { checkStandards } from './standardChecks';
import { parcelEdges, streetEdgeBearing, streetFacingDeg } from './streetEdge';
import { at, parcelRect, ringAt } from './testGeo';

const ok = <T>(items: T[]) => ({ state: 'ok' as const, items });
const failed = { state: 'failed' as const, message: 'HTTP 500' };
const site = (over: Partial<SiteData> = {}): SiteData => ({ roads: ok([]), reserves: ok([]), addresses: ok([]), trees: ok([]), easements: ok([]), contours: ok([]), ...over });
const poly = (ring: Position[]): PolygonGeometry => ({ type: 'Polygon', coordinates: [ring] });

/** Vicmap data for part of Bennie Street, Brunswick, 26 Dec 2026. An unnamed lane runs behind and beside these lots. */
const midBlock = poly([[144.9662031, -37.7669076], [144.9661949, -37.7669511], [144.9657838, -37.7669061], [144.9657922, -37.7668635], [144.9662031, -37.7669076]]);
const north = poly([[144.9662114, -37.7668644], [144.9662031, -37.7669076], [144.9657922, -37.7668635], [144.9657999, -37.7668194], [144.9662114, -37.7668644]]);
const south = poly([[144.9661949, -37.7669511], [144.9661866, -37.7669947], [144.9657752, -37.7669507], [144.9657838, -37.7669061], [144.9661949, -37.7669511]]);
const laneCorner = poly([[144.9661767, -37.7670464], [144.9661659, -37.7671031], [144.9657718, -37.7670607], [144.9657572, -37.7670453], [144.9657654, -37.7670024], [144.9661767, -37.7670464]]);
const beforeCorner = poly([[144.9661866, -37.7669947], [144.9661767, -37.7670464], [144.9657654, -37.7670024], [144.9657752, -37.7669507], [144.9661866, -37.7669947]]);
const bennie: Position[][] = [[[144.9661085, -37.7674017], [144.9661607, -37.7671302], [144.9661659, -37.7671031], [144.9661767, -37.7670464], [144.9661866, -37.7669947], [144.9661949, -37.7669511], [144.9662031, -37.7669076], [144.9662114, -37.7668644], [144.9662197, -37.766821], [144.966228, -37.7667771], [144.9662384, -37.7667228], [144.9662487, -37.7666685], [144.9662695, -37.7665599], [144.9664066, -37.7665746], [144.9663961, -37.7666288], [144.9663752, -37.7667375], [144.9663499, -37.7668756], [144.9663237, -37.7670092], [144.9663026, -37.7671177], [144.9662973, -37.767145], [144.9662458, -37.7674165], [144.9661085, -37.7674017]]];
const lane: Position[][] = [[[144.9659498, -37.7671074], [144.9657138, -37.7670484], [144.9657145, -37.7670205], [144.9657309, -37.7669412], [144.9657632, -37.7667852], [144.965786, -37.7666747], [144.9658148, -37.766528], [144.9658218, -37.7664774], [144.965858, -37.7665158], [144.9658373, -37.7666244], [144.9658166, -37.7667329], [144.9658088, -37.7667757], [144.9657999, -37.7668194], [144.9657922, -37.7668635], [144.9657838, -37.7669061], [144.9657752, -37.7669507], [144.9657654, -37.7670024], [144.9657572, -37.7670453], [144.9657718, -37.7670607], [144.9661659, -37.7671031], [144.9661607, -37.7671302], [144.9660527, -37.7671185], [144.9659498, -37.7671074]]];
const brunswick = site({
  roads: ok([
    { name: 'Bennie Street', line: [[144.9663276, -37.7666114], [144.9662294, -37.7671245]] },
    { name: 'Bennie Street', line: [[144.9662294, -37.7671245], [144.9661636, -37.7674684]] },
    { name: null, line: [[144.9657427, -37.7670347], [144.9657403, -37.7670708], [144.9662294, -37.7671245]] },
    { name: null, line: [[144.9657661, -37.766468], [144.9657981, -37.7665133], [144.965834, -37.7665191], [144.9657427, -37.7670347]] },
  ]),
  reserves: ok([bennie, lane]),
});

describe('street boundaries from real roads', () => {
  it('tells the street from the rear lane, where neighbouring lots alone cannot', () => {
    const guess = parcelEdges(midBlock, [north, south]);
    expect(guess.filter((e) => e.street)).toHaveLength(2);
    const edges = parcelEdges(midBlock, [north, south], brunswick);
    const streets = edges.filter((e) => e.street);
    expect(streets).toHaveLength(1);
    expect(streets[0].facingDeg).toBeGreaterThan(80);
    expect(streets[0].facingDeg).toBeLessThan(110);
    expect(roadsBeside(edges)).toEqual({ streets: ['Bennie Street'], lanes: ['Unnamed'] });
    expect(streetEdgeBearing(edges)!.method).toBe('road');
  });

  it('measures along the street, not along a longer lane beside the lot', () => {
    expect(streetEdgeBearing(parcelEdges(laneCorner, [beforeCorner]))!.edgeLengthM).toBeGreaterThan(30);
    const edges = parcelEdges(laneCorner, [beforeCorner], brunswick);
    expect(edges.filter((e) => e.street)).toHaveLength(1);
    expect(streetEdgeBearing(edges)!.edgeLengthM).toBeLessThan(8);
  });

  const lot = parcelRect(0, 0, 15, 40);
  const sides = [parcelRect(-15, 0, 0, 40), parcelRect(0, 40, 15, 80)];
  const ground = (x0: number, y0: number, x1: number, y1: number) => [ringAt([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]])];
  const corner = site({
    reserves: ok([ground(-50, -16, 31, 0), ground(15, 0, 31, 80)]),
    roads: ok([{ name: 'Front Street', line: ringAt([[-50, -8], [40, -8]]) }, { name: 'Side Road', line: ringAt([[23, -8], [23, 80]]) }]),
  });

  it('on a corner, uses the street in the address and falls back to the longer one', () => {
    expect(streetFacingDeg(parcelEdges(lot, sides, corner))).toBeCloseTo(90, 3);
    const addressed = parcelEdges(lot, sides, { ...corner, addresses: ok([{ at: at(7, 5), label: '1 FRONT STREET KEW 3101' }]) });
    expect(streetFacingDeg(addressed)).toBeCloseTo(180, 3);
    expect(addressed.filter((e) => e.street)).toHaveLength(2);
    expect(roadsBeside(addressed)!.streets).toEqual(['Front Street', 'Side Road']);
    const nextDoor = parcelEdges(lot, sides, { ...corner, addresses: ok([{ at: at(-7, 5), label: '3 FRONT STREET KEW 3101' }]) });
    expect(streetFacingDeg(nextDoor)).toBeCloseTo(90, 3);
  });

  it('does not call a boundary with no road a street, though no lot shares it', () => {
    const reserve = parcelEdges(lot, sides, site({ reserves: ok([ground(-50, -16, 50, 0)]), roads: ok([{ name: 'Front Street', line: ringAt([[-50, -8], [50, -8]]) }]) }));
    expect(reserve.find((e) => Math.abs(e.facingDeg - 90) < 1)).toMatchObject({ street: false, frontage: null });
  });

  it('treats a lane as the street when it is the only way in, or the address', () => {
    const only = site({ reserves: ok([ground(-50, -6, 50, 0)]), roads: ok([{ name: null, line: ringAt([[-50, -3], [50, -3]]) }]) });
    expect(roadsBeside(parcelEdges(lot, sides, only))).toEqual({ streets: ['Unnamed'], lanes: [] });
    const named = { ...corner, roads: ok([{ name: 'Front Lane', line: ringAt([[-50, -8], [40, -8]]) }, { name: 'Side Road', line: ringAt([[23, -8], [23, 80]]) }]) };
    expect(roadsBeside(parcelEdges(lot, sides, named))).toEqual({ streets: ['Side Road'], lanes: ['Front Lane'] });
    expect(roadsBeside(parcelEdges(lot, sides, { ...named, addresses: ok([{ at: at(7, 5), label: '1 FRONT LANE KEW 3101' }]) }))!.streets).toEqual(['Front Lane', 'Side Road']);
  });

  it('keeps the guess when roads fail to load or none touch the lot', () => {
    const guess = parcelEdges(lot, sides);
    for (const s of [site({ roads: failed }), site({ reserves: failed }), site()]) expect(parcelEdges(lot, sides, s)).toEqual(guess);
    expect(roadsBeside(guess)).toBeNull();
  });

  it('a wall by a rear lane is held to the rear setback, not the street one', () => {
    const rear = site({
      reserves: ok([ground(-50, -16, 50, 0), ground(-50, 40, 50, 44)]),
      roads: ok([{ name: 'Front Street', line: ringAt([[-50, -8], [50, -8]]) }, { name: null, line: ringAt([[-50, 42], [50, 42]]) }]),
    });
    const between = [parcelRect(-15, 0, 0, 40), parcelRect(15, 0, 30, 40)];
    const ring = ringAt([[4.5, 6], [10.5, 6], [10.5, 38], [4.5, 38]]);
    const run = (s: SiteData | null) => {
      const r = checkStandards({ kind: 'apartments', zones: ['HCTZ1'], parcel: lot, edges: parcelEdges(lot, between, s), blocks: [{ ring, storeys: 4, floorHeightM: 3 }], outline: ring, footprintM2: 192, within: true });
      return r.state === 'checked' ? Object.fromEntries(r.checks.map((c) => [c.id, c.status])) : {};
    };
    expect(run(null)).toMatchObject({ street: 'over', sides: 'meets' });
    expect(run(rear)).toMatchObject({ street: 'meets', sides: 'over' });
  });
});

describe('trees', () => {
  const tree = (x: number, y: number, over: Partial<Tree> = {}): Tree => ({ at: at(x, y), canopyRadiusM: 3, heightM: 8, year: '2019', ...over });
  it('counts trunks on the lot and under the building', () => {
    const trees = [tree(5, 5), tree(12, 35), tree(-2, 5)];
    expect(treesOn(parcelRect(0, 0, 15, 40), trees)).toEqual(trees.slice(0, 2));
    expect(treesUnder(ringAt([[2, 2], [13, 2], [13, 20], [2, 20]]), trees)).toEqual([trees[0]]);
  });
  it('a large tree is 5 m high with a 4 m canopy', () => {
    expect(isCanopyTree(tree(0, 0, { heightM: 5, canopyRadiusM: 2 }))).toBe(true);
    expect(isCanopyTree(tree(0, 0, { heightM: 4.9 }))).toBe(false);
    expect(isCanopyTree(tree(0, 0, { canopyRadiusM: 1.9 }))).toBe(false);
  });
});

describe('easements', () => {
  const lot = parcelRect(0, 0, 15, 40);
  const strip = ringAt([[0, 37], [15, 37]]);
  it('ignores a line along the boundary or next door', () => {
    expect(easementsOn(lot, [strip, ringAt([[0, 40], [15, 40]]), ringAt([[18, 0], [18, 40]])])).toEqual([strip]);
  });
  it('flags a building that reaches over one', () => {
    expect(buildingOnEasement(ringAt([[2, 5], [13, 5], [13, 38], [2, 38]]), [strip])).toBe(true);
    expect(buildingOnEasement(ringAt([[2, 5], [13, 5], [13, 36], [2, 36]]), [strip])).toBe(false);
  });
});

describe('slope', () => {
  const lot = parcelRect(0, 0, 15, 40);
  /** Level lines running east to west, dropping 1 m for every `run` metres north. */
  const falling = (run: number): Contour[] => [-2, -1, 0, 1, 2, 3, 4].map((i) => ({ altitudeM: 50 - i, line: ringAt([[-60, i * run], [60, i * run]]) }));
  it('reads the fall and its direction from the contours', () => {
    const s = slopeOf(lot, falling(20));
    if (s.kind !== 'falls') throw new Error('no slope');
    expect(s.fallM).toBeCloseTo(2, 1);
    expect(s.slopeDeg).toBeCloseTo((Math.atan(1 / 20) * 180) / Math.PI, 1);
    expect(Math.min(s.towardsDeg, 360 - s.towardsDeg)).toBeLessThan(0.5);
  });
  it('says nothing from one contour, none, or ones far away', () => {
    expect(slopeOf(lot, []).kind).toBe('few');
    expect(slopeOf(lot, falling(20).slice(2, 3)).kind).toBe('few');
    expect(slopeOf(lot, falling(20).map((c) => ({ ...c, line: ringAt([[300, 0], [400, 0]]) }))).kind).toBe('few');
  });
});
