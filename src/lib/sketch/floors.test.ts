import { describe, expect, it } from 'vitest';
import type { FloorUse } from './apartmentRules';
import { planApartments } from './apartments';
import { apartmentStats } from './apartmentStats';
import { addCut, blockAt, blocksOf, frontAt, type BlockView, type Split } from './blocks';
import { signedAreaM } from './clip';
import { designReducer, initialDesign, type Design, type DesignAction } from './design';
import { openEntrances } from './entrances';
import { checkForm, fitToStandards, type FitLot } from './fitStandards';
import { SHOP_FLOOR_M, heightsOf, topOf, useAt, withUse, type FloorHeights } from './floors';
import { polygonAreaM2 } from './measure';
import { localProjector, type Metres } from './projection';
import type { Closed } from './state';
import { floorsOf, levelsOf, tiersOf, type StepBack, type Tier } from './stepBacks';
import { parcelEdges } from './streetEdge';
import { ORIGIN, at, parcelRect, ringAt } from './testGeo';
import { rotate } from './testShapes';
import { viewCamera } from './viewCamera';
import { massParts } from '../../map/mass';

const local = localProjector(ORIGIN);
const BAR: Metres[] = [[0, 0], [40, 0], [40, 18], [0, 18]];
const ELL: Metres[] = [[0, 0], [45, 0], [45, 17], [17, 17], [17, 40], [0, 40]];
const area = (t: { ring: [number, number][] }) => polygonAreaM2(t.ring);
const bounds = (t: Tier) => {
  const pts = t.ring.map(local.project);
  return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))].map((v) => Math.round(v * 10) / 10);
};

describe('floor heights', () => {
  it('adds up floors that differ from the usual height', () => {
    const h: FloorHeights = { usualM: 3, own: { 1: 4.5, 3: 3.5 } };
    expect([0, 1, 2, 3, 5].map((n) => topOf(h, n))).toEqual([0, 4.5, 7.5, 11, 17]);
    expect(topOf(3, 4)).toBe(12);
  });

  it('stands each slab on the one below', () => {
    const slabs = massParts([{ rings: [ringAt(BAR)], storeys: 3 }], { usualM: 3, own: { 1: 4 } }).features.map((f) => [f.properties.base, f.properties.height]);
    expect(slabs).toEqual([[0, 4], [4, 7], [7, 10]]);
  });
});

describe('uses', () => {
  it('lets a block differ from its floor, and drops that when the whole floor is set', () => {
    const uses = withUse(withUse([], 1, 'shops'), 1, 'apartments', 'L');
    expect([useAt(uses, 1), useAt(uses, 1, 'L'), useAt(uses, 1, 'LR'), useAt(uses, 1, 'R'), useAt(uses, 2, 'R')]).toEqual(['shops', 'apartments', 'apartments', 'shops', 'apartments']);
    expect(withUse(uses, 1, 'offices')).toEqual([{ floor: 1, use: 'offices' }]);
    expect(withUse(uses, 1, 'apartments')).toEqual([]);
  });
});

describe('step-backs', () => {
  const step = (from: number, depthM: number, facingDeg?: number): StepBack => ({ from, depthM, ...(facingDeg === undefined ? {} : { facingDeg }) });

  it('moves every wall in, or only those facing one way', () => {
    const [low, high] = tiersOf(ringAt(BAR), { storeys: 6 }, [step(4, 3)]);
    expect([low.from, low.storeys, high.from, high.storeys]).toEqual([1, 3, 4, 6]);
    expect([bounds(low), bounds(high)]).toEqual([[0, 0, 40, 18], [3, 3, 37, 15]]);
    const oneSide = (deg: number, pts = BAR) => bounds(tiersOf(ringAt(pts), { storeys: 6 }, [step(4, 3, deg)])[1]);
    expect(oneSide(180)).toEqual([0, 3, 40, 18]);
    expect(oneSide(0)).toEqual([0, 0, 40, 15]);
    expect(oneSide(90, [...BAR].reverse())).toEqual([0, 0, 37, 18]);
  });

  it('adds up, floor by floor', () => {
    const tiers = tiersOf(ringAt(BAR), { storeys: 6 }, [step(5, 2), step(3, 3, 180)]);
    expect(tiers.map((t) => [t.from, t.storeys])).toEqual([[1, 2], [3, 4], [5, 6]]);
    expect(bounds(tiers[2])).toEqual([2, 5, 38, 16]);
  });

  it('keeps the shape of an L, turned or not, and cuts it into the same blocks', () => {
    const inner = (17 - 6) * 39 + (17 - 6) * 23;
    for (const deg of [0, 33]) expect(area(tiersOf(ringAt(rotate(ELL, deg)), { storeys: 5 }, [step(3, 3)])[1])).toBeCloseTo(inner, 0);
    const split = addCut({ storeys: 5 }, { path: '', cut: [at(17, 0), at(17, 17)] });
    const upper = tiersOf(ringAt(ELL), split, [step(3, 3)]).filter((t) => t.from === 3);
    expect(upper.map((t) => t.path).sort()).toEqual(['L', 'R']);
    expect(upper.reduce((sum, t) => sum + area(t), 0)).toBeCloseTo(inner, 0);
  });

  it('closes up a short chamfer, keeps a curve a curve, and can step one side of it', () => {
    const chamfered = ringAt([[0, 0], [38, 0], [40, 2], [40, 18], [0, 18]]);
    expect(area(tiersOf(chamfered, { storeys: 4 }, [step(3, 3)])[1])).toBeGreaterThan(34 * 12 - 5);
    // Only the walls on one side of a curve move, and the outline still closes.
    const circle = ringAt(Array.from({ length: 24 }, (_, i): Metres => [15 * Math.cos((i * Math.PI) / 12), 15 * Math.sin((i * Math.PI) / 12)]));
    expect(area(tiersOf(circle, { storeys: 4 }, [step(3, 3)])[1])).toBeCloseTo(24 * 0.5 * Math.sin(Math.PI / 12) * (15 - 3 / Math.cos(Math.PI / 24)) ** 2, 0);
    const oneSide = tiersOf(circle, { storeys: 4 }, [step(3, 3, 180)]);
    expect(oneSide).toHaveLength(2);
    expect(area(oneSide[1])).toBeLessThan(area(oneSide[0]) - 40);
  });

  it('leaves out and reports a step the building is too narrow for', () => {
    for (const pts of [BAR, [[0, 0], [45, 0], [45, 8], [8, 8], [8, 40], [0, 40]] as Metres[]]) {
      const { levels, tooDeep } = levelsOf(ringAt(pts), [step(3, 9)], 5);
      expect([levels.length, tooDeep.length]).toEqual([1, 1]);
    }
    expect(levelsOf(ringAt(BAR), [step(6, 3)], 5)).toMatchObject({ levels: [{ from: 1 }], tooDeep: [] });
  });

  it('only steps blocks that reach that floor', () => {
    const split: Split = { cut: [at(20, 0), at(20, 18)], left: { storeys: 2 }, right: { storeys: 6 } };
    const tiers = tiersOf(ringAt(BAR), split, [step(4, 3)]);
    expect(tiers.map((t) => [t.path, t.from, t.storeys])).toEqual([['L', 1, 2], ['R', 1, 3], ['R', 4, 6]]);
    // The wall over the lower block stays put.
    expect(bounds(tiers[2])).toEqual([20, 3, 37, 15]);
  });

  it('sees the lower roof in front of the wall above it', () => {
    const F = 500 / Math.tan((36.87 * Math.PI) / 360);
    const down = ([x, y]: Metres) => ({ x: 500 + (F * x) / 200, y: 500 - (F * y) / 200 });
    const G: Metres[] = [[-20, -20], [20, -20], [20, 20], [-20, 20]];
    const view: BlockView = { cam: viewCamera(G, G.map(down), { width: 1000, height: 1000 }, 36.87)!, ...local, heights: 3, flat: false };
    const tiers = tiersOf(ringAt(BAR), { storeys: 6 }, [step(4, 3)]);
    expect(blockAt(tiers, view.cam.project([1, 9, 9]), view)).toBe('');
    expect(frontAt(tiers, view.cam.project([1, 9, 9]), view)).toBe(tiers[0]);
    expect(frontAt(tiers, view.cam.project([20, 9, 18]), view)).toBe(tiers[1]);
    expect(blockAt(tiers, view.cam.project([-5, 9, 0]), view)).toBeNull();
  });
});

describe('layouts with step-backs and mixed floors', () => {
  const built = (pts: Metres[], storeys: Split, steps: StepBack[], uses: { floor: number; block?: string; use: FloorUse }[] = []) => {
    const ring = ringAt(pts);
    const plan = planApartments(ring, tiersOf(ring, storeys, steps), 3);
    if (plan.kind !== 'ok') throw new Error(plan.reason);
    return { plan, floors: openEntrances(plan, undefined, 90, uses).floors };
  };
  const covered = (f: ReturnType<typeof built>['floors'][number]) =>
    [...f.homes.map((h) => h.ring), ...f.premises.map((p) => p.ring), ...f.corridors, ...f.lobbies, ...f.cores.map((c) => c.ring), ...f.spare.map((s) => s.ring)].reduce((sum, r) => sum + polygonAreaM2(r), 0);

  it('lays the stepped floors out inside their own walls, with the stairs in line', () => {
    const { floors } = built(BAR, { storeys: 6 }, [{ from: 4, depthM: 3 }]);
    expect(floors.map((f) => [f.from, f.to])).toEqual([[1, 3], [4, 6]]);
    const [low, high] = floors;
    expect([covered(low), covered(high)].map(Math.round)).toEqual([720, 34 * 12]);
    for (const c of high.cores) expect(low.cores).toContainEqual(c);
    for (const p of high.homes.flatMap((h) => h.ring).map(local.project)) expect(p[0] > 2.9 && p[0] < 37.1 && p[1] > 2.9 && p[1] < 15.1).toBe(true);
    expect(low.escapes && high.escapes).toBe(true);
    // The floors below are not broken up by the line of the wall above.
    expect(low.spare.reduce((sum, s) => sum + s.areaM2, 0)).toBeLessThan(80);
  });

  it('gives each floor its own use', () => {
    const { floors } = built(BAR, { storeys: 5 }, [], [{ floor: 1, use: 'shops' }, { floor: 2, use: 'offices' }, { floor: 3, use: 'offices' }]);
    expect(floors.map((f) => [f.from, f.to, f.uses])).toEqual([[1, 1, ['shops']], [2, 3, ['offices']], [4, 5, ['apartments']]]);
    for (const f of floors) expect(covered(f)).toBeCloseTo(720, 0);
    const stats = apartmentStats(floors);
    expect(stats.offices).toBe(2 * floors[1].premises.length);
    expect(stats.efficiency).toBeLessThan(1);
  });

  it('gives one block of a floor its own use', () => {
    const split = addCut({ storeys: 4 }, { path: '', cut: [at(20, 0), at(20, 18)] });
    const ring = ringAt(BAR);
    const block = blocksOf(ring, split).find((b) => b.ring.every((p) => local.project(p)[0] < 20.1))!.path;
    const [ground, above] = built(BAR, split, [], [{ floor: 1, block, use: 'shops' }]).floors;
    expect(new Set(ground.uses)).toEqual(new Set(['shops', 'apartments']));
    for (const p of ground.premises) for (const c of p.ring) expect(local.project(c)[0]).toBeLessThan(20.1);
    for (const h of ground.homes) for (const c of h.ring) expect(local.project(c)[0]).toBeGreaterThan(19.9);
    expect(covered(ground)).toBeCloseTo(720, 0);
    expect(above.uses).toEqual(['apartments']);
  });
});

describe('standards and Fit', () => {
  const parcel = parcelRect(0, 0, 30, 40);
  const around = [parcelRect(-20, 0, 0, 40), parcelRect(30, 0, 50, 40), parcelRect(0, 40, 30, 80)];
  const lot = (over: Partial<FitLot> = {}): FitLot => ({ kind: 'townhouses', zones: ['GRZ'], parcel, edges: parcelEdges(parcel, around), heights: 3, trim: false, ...over });
  const ring = ringAt([[2, 9], [28, 9], [28, 34], [2, 34]]);
  const sides = (l: FitLot) => {
    const r = checkForm({ ring, storeys: 3 }, l);
    return r.state === 'checked' ? r.checks.find((c) => c.id === 'sides')!.status : r.state;
  };

  it('measures each setback at the height that stands there', () => {
    expect(sides(lot())).toBe('over');
    expect(sides(lot({ steps: [{ from: 3, depthM: 3 }] }))).toBe('meets');
    // A taller ground floor needs more room.
    expect(sides(lot({ steps: [{ from: 3, depthM: 3 }], heights: { usualM: 3, own: { 1: 6 } } }))).toBe('over');
  });

  it('pulls the drawn wall in when an upper wall is too close, and keeps the step', () => {
    const steps = [{ from: 3, depthM: 2 }];
    const plan = fitToStandards({ ring, storeys: 3 }, lot({ steps }));
    if (plan?.kind !== 'fit') throw new Error(JSON.stringify(plan));
    expect(plan.form.storeys).toBe(3);
    const xs = plan.form.ring.map((p) => local.project(p)[0]);
    expect(Math.min(...xs)).toBeGreaterThan(2.08);
    expect(Math.min(...xs)).toBeLessThan(2.12);
    const [low, high] = tiersOf(plan.form.ring, { storeys: 3 }, steps);
    expect(bounds(high)[0] - bounds(low)[0]).toBeCloseTo(2, 5);
  });
});

describe('the design', () => {
  const idle = { kind: 'idle', buildingType: 'multi-storey-apartment', mode: 'freehand' } as const;
  const ring = ringAt(BAR);
  const run = (actions: DesignAction[], from?: Design) =>
    actions.reduce(designReducer, from ?? [{ type: 'strokeStart' as const, point: ring[0] }, { type: 'strokeEnd' as const, outline: { ring, curved: false } }].reduce(designReducer, { ...initialDesign, sketch: idle, settled: idle }));
  const closed = (d: Design) => d.sketch as Closed;

  it('lifts a ground floor of shops until its height is set', () => {
    const shops = run([{ type: 'setUse', floor: 1, use: 'shops' }]);
    expect(topOf(heightsOf(closed(shops)), 4)).toBe(SHOP_FLOOR_M + 9);
    expect(topOf(heightsOf(closed(run([{ type: 'setOwnHeight', floor: 1, value: 5 }], shops))), 4)).toBe(14);
    expect(heightsOf(closed(run([{ type: 'setUse', floor: 1, use: 'apartments' }], shops)))).toBe(3);
    expect(heightsOf(closed(run([{ type: 'openTypePicker' }, { type: 'chooseType', id: 'house' }], shops)))).toBe(3);
  });

  it('undoes each step, use and floor height on its own', () => {
    const d = run([
      { type: 'setSteps', steps: [{ from: 3, depthM: 3 }] },
      { type: 'setOwnHeight', floor: 1, value: 4 },
      { type: 'setOwnHeight', floor: 1, value: 4.5 },
      { type: 'setOwnHeight', floor: 2, value: 3.5 },
    ]);
    expect(closed(d).suggestions.ownHeights).toEqual({ 1: 4.5, 2: 3.5 });
    const one = run([{ type: 'undo' }], d);
    expect(closed(one).suggestions.ownHeights).toEqual({ 1: 4.5 });
    const two = run([{ type: 'undo' }], one);
    expect(closed(two).suggestions).not.toHaveProperty('ownHeights');
    expect(closed(two).steps).toHaveLength(1);
    expect(closed(run([{ type: 'undo' }], two))).not.toHaveProperty('steps');
  });

  it('ignores a step or height that makes no sense', () => {
    const d = run([]);
    const bad: DesignAction[] = [{ type: 'setSteps', steps: [{ from: 1, depthM: 3 }] }, { type: 'setSteps', steps: [{ from: 3, depthM: 0 }] }, { type: 'setOwnHeight', floor: 1, value: 0 }];
    for (const a of bad) expect(run([a], d).sketch).toBe(d.sketch);
  });

  it('keeps townhouses across the whole floor, and forgets blocks once joined', () => {
    const cut = run([{ type: 'addCuts', cuts: [{ path: '', cut: [at(20, 0), at(20, 18)] }] }, { type: 'setUse', floor: 1, block: 'L', use: 'townhouses' }]);
    expect(closed(cut).uses).toEqual([{ floor: 1, use: 'townhouses' }]);
    const one = run([{ type: 'setUse', floor: 1, block: 'L', use: 'shops' }], cut);
    expect(closed(one).uses).toEqual([{ floor: 1, use: 'shops', block: 'L' }]);
    expect(closed(run([{ type: 'joinBlocks' }], one))).not.toHaveProperty('uses');
  });

  it('counts the floor area of every tier', () => {
    const tiers = tiersOf(ring, { storeys: 6 }, [{ from: 4, depthM: 3 }]);
    expect(tiers.reduce((sum, t) => sum + Math.abs(signedAreaM(t.ring.map(local.project))) * floorsOf(t), 0)).toBeCloseTo(3 * 720 + 3 * 34 * 12, 0);
  });
});
