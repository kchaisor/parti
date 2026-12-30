import { describe, expect, it } from 'vitest';
import { standingBlocks } from '../../map/standingBlocks';
import type { Position } from '../geo';
import type { Ground } from '../ground';
import { planApartments } from './apartments';
import { blocksOf, hitAt, type Block, type BlockView } from './blocks';
import { insideRing } from './clip';
import { designReducer, initialDesign, type Design, type DesignAction } from './design';
import { DIG_M } from './earthwork';
import { dropUnder, footingsOf } from './levels';
import { polygonAreaM2 } from './measure';
import { localProjector, type Metres } from './projection';
import { readDesign } from './savedBuilding';
import { HOME_STEP_M, INSIDE_STEP_M, LEAST_STEP_M, TOWNHOUSE_M, slopeSplit } from './slopeSplit';
import { designOf, tiersIn, type Closed } from './state';
import { ORIGIN, ringAt } from './testGeo';
import { rotate } from './testShapes';

const { project } = localProjector(ORIGIN);
/** Ground that falls evenly: metres of rise for each metre east and north. */
const slope = (east: number, north = 0): Ground => ({ at: (p) => { const [x, y] = project(p); return 60 + x * east + y * north; }, datumM: 60, intervalM: 1, contours: [] });
const rect = (w: number, d: number): Metres[] => [[0, 0], [w, 0], [w, d], [0, d]];

const act = (...actions: DesignAction[]): Design => actions.reduce(designReducer, initialDesign);
const drawn = (type: string, pts: Metres[]) => act({ type: 'parcelSelected' }, { type: 'chooseType', id: type }, { type: 'setMode', mode: 'polyline' }, ...ringAt(pts).map((point): DesignAction => ({ type: 'addVertex', point })), { type: 'finish' });
const closed = (d: Design) => d.sketch as Closed;
const step = (d: Design, ground: Ground) => designReducer(d, { type: 'setStepped', on: true, split: slopeSplit(closed(d), ground)! });
const falls = (s: Closed, ground: Ground) => footingsOf(ground, s).map((f) => f.highM - f.lowM);
const spanM = (b: Block, k: 0 | 1) => { const v = b.ring.map((p) => project(p)[k]); return Math.max(...v) - Math.min(...v); };

describe('stepping a building down a slope', () => {
  // About Kelvin's building of 30 Dec 2026: 48.9 by 14 m on ground that falls 2.8 m.
  const row = drawn('townhouses', rect(48.9, 14));
  const gentle = slope(0.057);

  it('cuts townhouses across the row, at the walls between equal homes', () => {
    const s = closed(step(row, gentle));
    const blocks = blocksOf(s.ring, s.split!);
    expect(blocks.length).toBeGreaterThan(2);
    const home = 48.9 / Math.round(48.9 / TOWNHOUSE_M);
    for (const b of blocks) {
      expect(spanM(b, 1)).toBeCloseTo(14, 1);
      expect(spanM(b, 0) / home).toBeCloseTo(Math.round(spanM(b, 0) / home), 1);
    }
    expect(blocks.reduce((sum, b) => sum + polygonAreaM2(b.ring), 0)).toBeCloseTo(48.9 * 14, 0);
    expect(Math.max(...falls(closed(row), gentle))).toBeCloseTo(2.8, 1);
    expect(Math.max(...falls(s, gentle))).toBeLessThan(1.1);
  });

  it('steps more often where the ground is steeper', () => {
    const count = (g: Ground) => footingsOf(g, closed(step(row, g))).length;
    expect(count(slope(0.15))).toBeGreaterThan(count(gentle));
  });

  /** Floor levels in order along the slope. */
  const levels = (s: Closed, ground: Ground) => footingsOf(ground, s).map((f) => f.floorM).sort((a, b) => a - b);
  const steps = (s: Closed, ground: Ground) => levels(s, ground).slice(1).map((m, i) => m - levels(s, ground)[i]);

  it('keeps the step between homes small, and steps at every home once the ground is too steep for that', () => {
    const s = closed(step(row, gentle));
    expect(Math.max(...steps(s, gentle))).toBeLessThan(HOME_STEP_M + 0.05);
    const steep = slope(0.15);
    expect(footingsOf(steep, closed(step(row, steep)))).toHaveLength(Math.round(48.9 / TOWNHOUSE_M));
  });

  it('never digs a block in, or steps inside a home, further than the limits on a moderate slope', () => {
    for (const [d, ground] of [[drawn('house', rect(20, 12)), slope(0.15)], [row, slope(0, 0.2)]] as const) {
      const s = closed(step(d, ground));
      expect(Math.max(...falls(s, ground)) / 2).toBeLessThanOrEqual(DIG_M);
      expect(Math.max(...steps(s, ground))).toBeLessThanOrEqual(INSIDE_STEP_M);
    }
  });

  it('cuts along the building where the ground falls from front to back', () => {
    const s = closed(step(row, slope(0, 0.2)));
    blocksOf(s.ring, s.split!).forEach((b) => expect(spanM(b, 0)).toBeCloseTo(48.9, 1));
  });

  it.each(['townhouses', 'house', 'multi-storey-apartment'])('leaves %s on one level where the ground is nearly flat', (type) => {
    expect(slopeSplit(closed(drawn(type, rect(48.9, 16))), slope(0.004))).toBeNull();
  });

  it('puts every block on its own level, and measures heights from there', () => {
    const s = closed(step(row, gentle));
    const floors = footingsOf(gentle, s).map((f) => f.floorM);
    expect(Math.max(...floors) - Math.min(...floors)).toBeGreaterThan(LEAST_STEP_M);
    const drops = (b: Closed) => tiersIn(b).map((t) => dropUnder(gentle)(b, t));
    expect(Math.max(...drops(s))).toBeLessThan(0.6);
    const { stepped: _stepped, ...level } = s;
    expect(Math.max(...drops(level))).toBeCloseTo(1.4, 1);
  });

  it('is one undo step, goes back to one level, and is kept when saved', () => {
    const d = step(row, gentle);
    expect(closed(designReducer(d, { type: 'undo' })).split).toBeUndefined();
    const level = closed(designReducer(d, { type: 'setStepped', on: false }));
    expect([level.stepped, level.split]).toEqual([undefined, closed(d).split]);
    const joined = closed(designReducer(d, { type: 'joinBlocks' }));
    expect([joined.stepped, joined.split]).toEqual([undefined, undefined]);
    expect(readDesign(JSON.parse(JSON.stringify(designOf(d.sketch))))?.stepped).toBe(true);
    expect(designReducer(row, { type: 'setStepped', on: true })).toBe(row);
  });
});

describe('apartments on a slope', () => {
  const shapes: [string, Metres[]][] = [
    ['a bar', rect(60, 18)],
    ['a turned bar', rotate(rect(70, 17), 33)],
    ['an L', [[0, 0], [45, 0], [45, 17], [17, 17], [17, 40], [0, 40]]],
  ];
  it.each(shapes)('steps %s only where each block has its own lift, stair and way in', (_, pts) => {
    const ground = slope(0.06, 0.02);
    const s = closed(step(drawn('multi-storey-apartment', pts), ground));
    const blocks = blocksOf(s.ring, s.split!);
    expect(blocks.length).toBeGreaterThan(1);
    const plan = planApartments(s.ring, tiersIn(s), 3);
    if (plan.kind !== 'ok') throw new Error(plan.reason);
    const rings = blocks.map((b) => b.ring.map(project));
    const [floor] = plan.floors;
    const rooms = [...floor.homes.map((h) => h.ring), ...floor.cores.map((c) => c.ring), ...floor.corridors];
    const owners = rooms.map((room) => {
      const m = room.map(project);
      const mid: Metres = [m.reduce((n, p) => n + p[0], 0) / m.length, m.reduce((n, p) => n + p[1], 0) / m.length];
      const inside = m.map((p): Metres => [p[0] + (mid[0] - p[0]) * 0.03, p[1] + (mid[1] - p[1]) * 0.03]);
      const own = rings.findIndex((r) => inside.every((p) => insideRing(p, r)));
      expect(own).toBeGreaterThanOrEqual(0);
      return own;
    });
    const coresIn = owners.slice(floor.homes.length, floor.homes.length + floor.cores.length);
    expect(new Set(coresIn).size).toBe(blocks.length);
    expect(plan.floors.every((f) => f.escapes)).toBe(true);
    // Taken apart for the map, nothing is lost and nothing is drawn twice.
    const split = standingBlocks({ parts: [], heights: 3, homes: plan.floors }, blocks, () => undefined);
    for (const key of ['homes', 'cores', 'corridors', 'spare'] as const) expect(split.reduce((n, b) => n + b.homes![0][key].length, 0)).toBe(floor[key].length);
  });
});

describe('apartments on steeper ground', () => {
  // The limit is weighed against homes lost, so a few centimetres past it are allowed.
  it.each([0.1, 0.15])('are cut so no block digs in or stands up more than about a metre on a slope of %s', (fall) => {
    const ground = slope(fall);
    const s = closed(step(drawn('multi-storey-apartment', rect(62, 17)), ground));
    expect(Math.max(...falls(s, ground)) / 2).toBeLessThan(DIG_M + 0.05);
  });
});

describe('picking on a stepped building', () => {
  // Looking straight north along the ground: a pixel's y is its height, and the nearer block hides the one behind.
  const at = ringAt;
  const block = (path: string, x0: number, upM: number): Block => ({ path, ring: at([[x0, 0], [x0 + 10, 0], [x0 + 10, 10], [x0, 10]]), storeys: 2, upM });
  const view: BlockView = {
    // Down at 45 degrees from the south: a point's screen y is its height plus how far north it is.
    cam: { centre: [0, -1000, 1000], project: ([x, y, z]) => ({ x, y: y + z }), atHeight: ({ x, y }, z) => [x, y - z] } as BlockView['cam'],
    project: (p: Position) => project(p),
    unproject: localProjector(ORIGIN).unproject,
    heights: 3,
    flat: false,
  };
  it('finds each block at its own height', () => {
    const blocks = [block('L', 0, -1), block('R', 10, 2)];
    // The same height on screen is roof on the low block and wall on the high one.
    expect(hitAt(blocks, { x: 5, y: 6 }, view)).toMatchObject({ block: { path: 'L' }, height: 5 });
    expect(hitAt(blocks, { x: 15, y: 6 }, view)?.block.path).toBe('R');
    expect(hitAt(blocks, { x: 15, y: 6 }, view)?.height).toBeCloseTo(6, 1);
    expect(hitAt(blocks, { x: 5, y: -0.5 }, view)?.height).toBeCloseTo(-0.5, 1);
    expect(hitAt(blocks, { x: 15, y: 1 }, view)).toBeNull();
  });
});
