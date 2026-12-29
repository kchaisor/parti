import { describe, expect, it } from 'vitest';
import type { PolygonGeometry } from '../geo';
import { addCut, blocksOf, cornerCuts, mapStoreys, type Split } from './blocks';
import { BUILDING_TYPES, type BuildingKind } from './buildingTypes';
import { checkForm } from './fitStandards';
import { defaultSuggestions } from './mass';
import { localProjector, type Metres } from './projection';
import type { SetbackLot } from './pullLimits';
import { sketchReducer, type Closed, type PullStart, type SketchAction } from './state';
import { parcelEdges, type ParcelEdge } from './streetEdge';
import { ORIGIN, at, parcelRect, ringAt } from './testGeo';

// A 40 × 60 m lot with its street to the south.
const parcel = parcelRect(0, 0, 40, 60);
const west = parcelRect(-20, 0, 0, 60);
const east = parcelRect(40, 0, 60, 60);
const north = parcelRect(0, 60, 40, 90);
const south = parcelRect(0, -30, 40, 0);
const lot = (zone: string, neighbours: PolygonGeometry[] = [west, east, north]): SetbackLot => ({ zones: [zone], edges: parcelEdges(parcel, neighbours) });
const box = (x0: number, y0: number, x1: number, y1: number): Metres[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const [S, E, N, W] = [0, 1, 2, 3];

const built = (kind: BuildingKind, storeys: number, ring: Metres[], over: Partial<Closed> = {}): Closed => ({
  kind: 'closed',
  buildingType: BUILDING_TYPES.find((t) => t.kind === kind)!.id,
  mode: 'polyline',
  ring: ringAt(ring),
  suggestions: { ...defaultSuggestions(storeys), floorHeightM: 3 },
  confirmed: true,
  ...over,
});
const drag = (s: Closed, start: PullStart, to: Metres, setbacks?: SetbackLot) =>
  ([{ type: 'pullStart', ...start }, { type: 'pullMove', point: at(...to), parcel, setbacks }] as SketchAction[]).reduce(sketchReducer, s) as Closed;
const FAR: Metres[] = [[20, -100], [140, 30], [20, 160], [-100, 30]];
const MID: Metres = [20, 30];
/** Drags a wall far out of the lot and says where it stopped. */
const out = (s: Closed, edge: number, setbacks?: SetbackLot) => drag(s, { edge, point: at(...MID) }, FAR[edge], setbacks);
const bounds = (s: Closed) => {
  const m = s.ring.map(localProjector(ORIGIN).project);
  return [Math.min(...m.map((p) => p[0])), Math.min(...m.map((p) => p[1])), Math.max(...m.map((p) => p[0])), Math.max(...m.map((p) => p[1]))];
};
const stops = (s: Closed, setbacks?: SetbackLot) => {
  const b = [S, E, N, W].map((edge) => bounds(out(s, edge, setbacks)));
  return [b[S][1], 40 - b[E][2], 60 - b[N][3], b[W][0]];
};
const near = (got: number[], want: number[]) => got.forEach((v, i) => expect(v).toBeCloseTo(want[i], 2));

describe('a pull stops at the setbacks', () => {
  const middle = box(14, 14, 26, 46);

  it('mid-rise: 4.5 m from the street and the sides, and it says so', () => {
    near(stops(built('apartments', 4, middle), lot('MUZ')), [4.5, 4.5, 4.5, 4.5]);
    expect(out(built('apartments', 4, middle), E, lot('MUZ')).pull).toMatchObject({ clamped: 'setback', limit: '4.5 m setback' });
  });

  it('mid-rise: more from a south boundary, and more again when tall', () => {
    const streetNorth = lot('MUZ', [west, east, south]);
    near(stops(built('apartments', 4, middle), streetNorth), [6, 4.5, 4.5, 4.5]);
    near(stops(built('apartments', 5, middle), streetNorth), [12, 4.5, 4.5, 4.5]);
  });

  it('mid-rise on a corner: 3 m from either street', () => {
    near(stops(built('apartments', 4, middle), lot('MUZ', [west, north])), [3, 3, 4.5, 4.5]);
  });

  it('low-rise: the easier of the two side rules, and no figure for the street, which follows the neighbours', () => {
    near(stops(built('townhouses', 2, middle), lot('GRZ')), [0.02, 1.72, 1.72, 1.72]);
    near(stops(built('townhouses', 3, middle), lot('GRZ')), [0.02, 3, 3, 3]);
    expect(out(built('townhouses', 2, middle), S, lot('GRZ')).pull).toMatchObject({ clamped: 'boundary' });
  });

  it('a low wall may go onto the boundary, but not for longer than is allowed', () => {
    const short = built('house', 1, box(14, 14, 26, 30));
    near([40 - bounds(out(short, E, lot('NRZ')))[2]], [0.02]);
    // 10 m plus a quarter of the other 50 m.
    const long = out(built('house', 1, middle), E, lot('NRZ'));
    near([40 - bounds(long)[2]], [1]);
    expect(long.pull).toMatchObject({ clamped: 'setback', limit: '22.5 m of wall on boundary' });
  });

  it('corners and swung walls stop too', () => {
    const s = built('apartments', 4, middle);
    const corner = drag(s, { kind: 'vertex', vertex: 1, point: at(26, 14) }, [60, 14], lot('MUZ'));
    const swung = drag(s, { kind: 'hinge', edge: 1, vertex: 1, point: at(26, 14) }, [60, 14], lot('MUZ'));
    for (const r of [corner, swung]) {
      near([40 - bounds(r)[2]], [4.5]);
      expect(r.pull!.clamped).toBe('setback');
    }
  });

  it('each block of a split building keeps to the setback for its own height', () => {
    // An L, 2 storeys to the west and 5 to the east. Its street is to the north, so the south boundary asks 12 m of the tall block and 6 m of one up to 13.5 m.
    const L: Metres[] = [[14, 20], [30, 20], [30, 30], [22, 30], [22, 46], [14, 46]];
    const whole = { storeys: 5 };
    const cut = cornerCuts(ringAt(L), whole).reduce<Split>(addCut, whole);
    const lowest = (s: Closed, storeys: number) =>
      Math.min(...blocksOf(s.ring, s.split!).filter((b) => b.storeys === storeys).flatMap((b) => b.ring.map((p) => localProjector(ORIGIN).project(p)[1])));
    const eastOnly = blocksOf(ringAt(L), cut).filter((b) => Math.min(...b.ring.map((p) => localProjector(ORIGIN).project(p)[0])) < 21);
    const split = eastOnly.reduce((all, b) => mapStoreys(all, () => 2, b.path), cut);
    const s = built('apartments', 5, L, { split });
    expect(new Set(blocksOf(s.ring, split).map((b) => b.storeys))).toEqual(new Set([2, 5]));
    const after = out(s, S, lot('MUZ', [west, east, south]));
    expect(lowest(after, 5)).toBeCloseTo(12, 2);
    const allLow = { ...s, split: mapStoreys(split, () => 4) };
    expect(lowest(out(allLow, S, lot('MUZ', [west, east, south])), 4)).toBeCloseTo(6, 2);
  });

  it('a drag that ends short of the setback is left alone', () => {
    const r = drag(built('apartments', 4, middle), { edge: E, point: at(26, 30) }, [30, 30], lot('MUZ'));
    expect(r.pull).toMatchObject({ clamped: 'none' });
    expect(r.pull).not.toHaveProperty('limit');
    near([bounds(r)[2]], [30]);
  });
});

describe('a wall already past a setback', () => {
  const close = built('apartments', 4, box(14, 14, 38, 46));

  it('is not moved, can come in, and cannot go further out', () => {
    expect(out(close, E, lot('MUZ')).pull).toMatchObject({ clamped: 'setback', limit: '4.5 m setback' });
    near([bounds(out(close, E, lot('MUZ')))[2]], [38]);
    const inward = drag(close, { edge: E, point: at(38, 30) }, [37, 30], lot('MUZ'));
    expect(inward.pull).toMatchObject({ clamped: 'none' });
    near([bounds(inward)[2]], [37]);
  });

  it('leaves the other walls free up to their own setbacks', () => {
    near([60 - bounds(out(close, N, lot('MUZ')))[3]], [4.5]);
  });

  it('does not creep over many drags', () => {
    let s = built('apartments', 4, box(14, 14, 26, 46));
    for (let i = 0; i < 50; i++) s = sketchReducer(out(s, E, lot('MUZ')), { type: 'pullEnd' }) as Closed;
    expect(40 - bounds(s)[2]).toBeCloseTo(4.5, 3);
  });
});

describe('where Parti has no figure, a pull stops at the boundary as before', () => {
  const s = built('apartments', 4, box(14, 14, 26, 46));
  const free = [0.02, 0.02, 0.02, 0.02];
  const allStreet: ParcelEdge[] = parcelEdges(parcel, []);

  it.each<[string, Closed, SetbackLot | undefined]>([
    ['no lot given', s, undefined],
    ['the zone is still loading', s, { ...lot('MUZ'), zones: null }],
    ['two zones', s, { ...lot('MUZ'), zones: ['GRZ', 'MUZ'] }],
    ['a commercial zone', s, lot('C1Z')],
    ['7 storeys', built('apartments', 7, box(14, 14, 26, 46)), lot('MUZ')],
    ['no telling which side is the street', s, { zones: ['MUZ'], edges: allStreet }],
  ])('%s', (_name, building, setbacks) => {
    near(stops(building, setbacks), free);
  });
});

it('never turns a building that meets the setback checks into one that misses them', () => {
  const cases: [BuildingKind, number, string][] = [['apartments', 5, 'MUZ'], ['apartments', 3, 'GRZ'], ['townhouses', 2, 'NRZ'], ['house', 1, 'NRZ'], ['house', 2, 'GRZ']];
  for (const neighbours of [[west, east, north], [west, north], [west, east, south]]) {
    for (const [kind, storeys, zone] of cases) {
      const setbacks = lot(zone, neighbours);
      let s = built(kind, storeys, box(14, 14, 26, 44));
      for (const edge of [E, N, W, S, E, N]) s = sketchReducer(out(s, edge, setbacks), { type: 'pullEnd' }) as Closed;
      const result = checkForm({ ring: s.ring, storeys }, { kind, zones: setbacks.zones, parcel, edges: setbacks.edges, heights: 3, trim: false });
      const missed = result.state === 'checked' ? result.checks.filter((c) => c.status === 'over' && (c.id === 'sides' || c.id === 'street')) : ['not checked'];
      expect(missed).toEqual([]);
    }
  }
});
