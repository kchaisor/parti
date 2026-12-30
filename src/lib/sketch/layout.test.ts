import { describe, expect, it } from 'vitest';
import type { Position } from '../geo';
import { planApartments, type FloorPlan } from './apartments';
import { addCut, blocksOf } from './blocks';
import { insideRing } from './clip';
import { designReducer, initialDesign, type DesignAction } from './design';
import { openEntrances } from './entrances';
import { sizesFor, targetsOf, tidyLayout, type Layout } from './layout';
import { polygonAreaM2 } from './measure';
import { besideHome, homeAt, loadedOn, locked, merged, unlocked, wallMover, movedCore, movedCorridor, sideOf, turnedCore, withStair, withoutCore } from './places';
import { localProjector, type Metres } from './projection';
import { tiersOf } from './stepBacks';
import { faultsOf } from './testAudit';
import { ORIGIN, at, ringAt } from './testGeo';
import { rng } from './testShapes';

const { project } = localProjector(ORIGIN);
const BAR: Metres[] = [[0, 0], [50, 0], [50, 18], [0, 18]];
const ELL: Metres[] = [[0, 0], [45, 0], [45, 17], [17, 17], [17, 40], [0, 40]];

function planOf(pts: Metres[], layout?: Layout, storeys = 5) {
  const ring = ringAt(pts);
  const plan = planApartments(ring, [{ path: '', ring, storeys }], 3, layout);
  if (plan.kind !== 'ok') throw new Error(plan.reason);
  return plan;
}
const areaOf = (f: FloorPlan) =>
  [...f.homes.map((h) => h.ring), ...f.corridors, ...f.lobbies, ...f.cores.map((c) => c.ring), ...f.spare.map((s) => s.ring)].reduce((sum, r) => sum + polygonAreaM2(r), 0);
const areaOfAll = (f: FloorPlan) => areaOf(f) + f.premises.reduce((sum, p) => sum + polygonAreaM2(p.ring), 0);
const xy = (p: Position) => project(p).map((v) => Number(v.toFixed(1)));
const share = (floors: FloorPlan[], kind: string) => {
  const homes = floors.flatMap((f) => f.homes);
  return homes.filter((h) => h.kind === kind).length / homes.length;
};

describe('moving stairs and lifts', () => {
  const plan = planOf(BAR);
  const lift = plan.cores.findIndex((c) => c.lift);

  it('puts a dragged core where it was dropped and leaves the others alone', () => {
    const moved = planOf(BAR, movedCore(plan, undefined, lift, at(25, 14)));
    expect(moved.cores).toHaveLength(plan.cores.length);
    const [x, y] = xy(moved.cores[lift].at);
    expect(Math.abs(x - 25)).toBeLessThan(0.6);
    expect(y).toBeGreaterThan(9);
    plan.cores.forEach((c, i) => i !== lift && expect(xy(moved.cores[i].at)).toEqual(xy(c.at)));
    expect(areaOf(moved.floors[0])).toBeCloseTo(900, 0);
  });

  it('stays put when laid out again', () => {
    const once = planOf(BAR, movedCore(plan, undefined, lift, at(25, 14)));
    expect(planOf(BAR, { cores: once.cores }).cores.map((c) => xy(c.at))).toEqual(once.cores.map((c) => xy(c.at)));
  });

  it('says when doors are too far from a stair, and one more stair can fix it', () => {
    const alone = { cores: [{ at: at(3, 14), lift: true }] };
    const far = planOf(BAR, alone);
    expect(far.stairs).toBe(1);
    expect(far.floors[0].escapes).toBe(false);
    const fixed = planOf(BAR, withStair(far, alone)!);
    expect(fixed.stairs).toBe(2);
    expect(fixed.floors[0].escapes).toBe(true);
  });

  it('never removes the last lift', () => {
    const single = { cores: plan.cores.map((c, i) => ({ ...c, lift: i === lift })) };
    const one = planOf(BAR, single);
    expect(one.cores.filter((c) => c.lift)).toHaveLength(1);
    const last = one.cores.findIndex((c) => c.lift);
    expect(withoutCore(one, single, last)).toBeNull();
    expect(withoutCore(one, single, one.cores.findIndex((c) => !c.lift))!.cores).toHaveLength(one.cores.length - 1);
  });

  it('keeps placed stairs when the building changes', () => {
    const { cores } = movedCore(plan, undefined, lift, at(25, 14));
    const longer = planOf([[0, 0], [58, 0], [58, 18], [0, 18]], { cores });
    expect(Math.abs(xy(longer.cores[lift].at)[0] - 25)).toBeLessThan(1);
  });
});

describe('turning stairs and lifts', () => {
  const middle = (ring: Position[]) => ring.map(project).reduce((sum, p) => [sum[0] + p[0] / ring.length, sum[1] + p[1] / ring.length], [0, 0]);
  /** From the stair to the middle of its lifts, and the size of the stair. */
  const shape = (plan: ReturnType<typeof planOf>, i: number) => {
    const core = plan.floors[0].cores[i];
    const [stair, lift] = [middle(core.stair), core.lifts[0] ? middle(core.lifts[0]) : null];
    const [xs, ys] = [0, 1].map((k) => core.stair.map((p) => project(p)[k]));
    return { liftX: lift && Math.sign(Math.round((lift[0] - stair[0]) * 10)), wide: Math.round((Math.max(...xs) - Math.min(...xs)) * 10) / 10, deep: Math.round((Math.max(...ys) - Math.min(...ys)) * 10) / 10 };
  };
  const turn = (pts: Metres[], layout: Layout | undefined, i: number, storeys = 5) => turnedCore(planOf(pts, layout, storeys), layout, i, (l) => planOf(pts, l, storeys));

  it('puts the lifts at the other end first, then runs the stair along the corridor, and comes back round', () => {
    const start = planOf(BAR);
    const i = start.cores.findIndex((c) => c.lift);
    const [first, others] = [shape(start, i), start.cores.filter((_, j) => j !== i).map((c) => xy(c.at))];
    let layout: Layout | undefined;
    const seen = Array.from({ length: 4 }, () => {
      layout = { ...layout, ...turn(BAR, layout, i)! };
      const plan = planOf(BAR, layout);
      expect(plan.lifts).toBe(start.lifts);
      expect(plan.cores.filter((_, j) => j !== i).map((c) => xy(c.at))).toEqual(others);
      for (const f of plan.floors) expect(faultsOf(f)).toEqual([]);
      return shape(plan, i);
    });
    expect(seen).toEqual([{ liftX: -first.liftX!, wide: 2.8, deep: 5.5 }, { liftX: -first.liftX!, wide: 5.5, deep: 2.8 }, { liftX: first.liftX, wide: 5.5, deep: 2.8 }, first]);
  });

  it('turns a plain fire stair only two ways', () => {
    const { cores } = planOf(BAR);
    const i = cores.length - 1;
    const once = turn(BAR, { cores: cores.map((c, j) => ({ ...c, lift: j !== i })) }, i)!;
    expect(shape(planOf(BAR, once), i)).toMatchObject({ wide: 5.5, deep: 2.8 });
    expect(shape(planOf(BAR, turn(BAR, once, i)!), i)).toMatchObject({ wide: 2.8, deep: 5.5 });
  });

  it('keeps its way round when it is dragged, when another core moves and when the building is laid out again', () => {
    const start = planOf(BAR);
    const [i, j] = [0, start.cores.length - 1];
    expect(j).toBeGreaterThan(i);
    const turned = turn(BAR, undefined, i)!;
    const plan = planOf(BAR, turned);
    for (const layout of [movedCore(plan, turned, i, at(25, 14)), movedCore(plan, turned, i, at(25, 4)), movedCore(plan, turned, j, at(40, 4)), { cores: plan.cores }]) expect(shape(planOf(BAR, layout), i)).toEqual(shape(plan, i));
  });

  const U: Metres[] = [[0, 0], [50, 0], [50, 40], [34, 40], [34, 16], [16, 16], [16, 40], [0, 40]];
  it.each<[string, Metres[], number, number]>([
    ['an L', ELL, 5, 45 * 17 + 17 * 23],
    ['a U', U, 8, 50 * 40 - 18 * 24],
    ['a deep block', [[0, 0], [45, 0], [45, 28], [0, 28]], 6, 45 * 28],
    ['a slim bar', [[0, 0], [30, 0], [30, 10], [0, 10]], 3, 300],
  ])('loses no lift, stair or floor in %s, with shops below', (_, pts, storeys, area) => {
    const start = planOf(pts, undefined, storeys);
    start.cores.forEach((core, i) => {
      let layout: Layout | undefined;
      for (let k = 0; k < (core.lift ? 3 : 1); k++) {
        const places = turn(pts, layout, i, storeys);
        if (!places) return expect(core.lift).toBe(false);
        layout = { ...layout, ...places };
        const plan = planOf(pts, layout, storeys);
        expect([plan.lifts, plan.stairs]).toEqual([start.lifts, start.stairs]);
        for (const f of openEntrances(plan, undefined, 180, [{ floor: 1, use: 'shops' }]).floors) expect(areaOfAll(f)).toBeCloseTo(area, 0);
        expect(faultsOf(plan.floors[0]).filter((x) => !x.includes('too far from a stair'))).toEqual([]);
      }
    });
  }, 30_000);

  it('keeps a locked home when the core beside it turns', () => {
    const plan = planOf(BAR);
    const i = plan.cores.findIndex((c) => c.lift);
    for (const home of plan.floors[0].homes) {
      const held = locked(plan, undefined, plan.floors[0], home);
      expect(planOf(BAR, turn(BAR, held, i)!).floors[0].homes.some((h) => h.kept && Math.abs(h.areaM2 - home.areaM2) < 0.1)).toBe(true);
    }
  });
});

describe('moving corridors', () => {
  it('switches a wing between homes on both sides and on one', () => {
    const plan = planOf(BAR);
    expect(sideOf(plan.corridors[0])).toBe('both');
    for (const side of [0, 1] as const) {
      const single = planOf(BAR, loadedOn(plan, undefined, 0, side)!);
      expect(single.floors[0].wings.map((w) => w.loading)).toEqual(['single']);
      expect(sideOf(single.corridors[0])).toBe(side);
      expect(areaOf(single.floors[0])).toBeCloseTo(900, 0);
      expect(sideOf(planOf(BAR, loadedOn(single, undefined, 0, 'both')!).corridors[0])).toBe('both');
    }
    const shallow = planOf([[0, 0], [40, 0], [40, 10], [0, 10]]);
    expect(loadedOn(shallow, undefined, 0, 'both')).toBeNull();
  });

  it('follows a drag, keeping room for homes on each side', () => {
    const plan = planOf(BAR);
    const middle = (y: number) => xy(planOf(BAR, movedCorridor(plan, undefined, 0, at(25, y))).corridors[0].at)[1];
    expect(middle(10.5)).toBeCloseTo(10.5, 1);
    expect(middle(12.5)).toBeCloseTo(11.7, 1);
    expect(middle(17)).toBeCloseTo(17.2, 1);
  });

  it('leaves no gaps in an L wherever the corridors and stairs go', () => {
    const rand = rng(5);
    const plan = planOf(ELL);
    for (let k = 0; k < 48; k++) {
      const spot = () => at(rand() * 45, rand() * 40);
      const layout = { corridors: [at(31, rand() * 17), at(rand() * 17, 28)], ...(k % 6 ? { cores: plan.cores.map((c) => ({ ...c, at: spot() })) } : {}) };
      for (const f of openEntrances(planOf(ELL, layout), undefined, 180).floors) expect(areaOf(f)).toBeCloseTo(45 * 17 + 17 * 23, 0);
    }
  });
});

describe('single apartments', () => {
  const plan = planOf(ELL);
  const [floor] = plan.floors;
  // Two plain rectangles, side by side with no stair between.
  const home = floor.homes.find((h) => {
    const after = besideHome(floor, h, 'end');
    return after && h.ring.length === 4 && after.ring.length === 4 && h.areaM2 > 55 && after.areaM2 > 55;
  })!;
  const next = besideHome(floor, home, 'end')!;
  const same = (f: FloorPlan, p: Position) => homeAt(f, p)!;
  const whole = 45 * 17 + 17 * 23;

  it('keeps a locked home the same size when the mix changes around it, until it is unlocked', () => {
    const held = locked(plan, undefined, floor, home);
    const mixed = planOf(ELL, { ...held, mix: { studio: 100 } });
    const after = same(mixed.floors[0], home.label);
    expect([after.kept, after.kind]).toEqual([true, home.kind]);
    expect(after.areaM2).toBeCloseTo(home.areaM2, 1);
    expect(mixed.floors[0].homes.filter((h) => h.kept)).toHaveLength(1);
    expect(areaOf(mixed.floors[0])).toBeCloseTo(whole, 0);
    expect(unlocked(mixed, held, mixed.floors[0], after).kept).toEqual([]);
    expect(mixed.dropped).toBe(0);
  });

  it('merges two neighbours into one', () => {
    const one = planOf(ELL, merged(plan, undefined, floor, home, next)!);
    const after = same(one.floors[0], home.label);
    expect(after.areaM2).toBeCloseTo(home.areaM2 + next.areaM2, 1);
    expect(one.floors[0].homes).toHaveLength(floor.homes.length - 1);
    expect(areaOf(one.floors[0])).toBeCloseTo(whole, 0);
    const before = unlocked(one, one.floors[0].homes.length ? { kept: merged(plan, undefined, floor, home, next)!.kept } : undefined, one.floors[0], after);
    expect(planOf(ELL, before).floors[0].homes).toHaveLength(floor.homes.length);
  });

  it('moves a shared wall, but never far enough to spoil either home', () => {
    const { at: spot, along } = floor.rows[home.row];
    const move = wallMover(plan, undefined, floor, home, next);
    for (const a of [home.a1 + 1, home.a1 - 1, home.a0 - 20, next.a1 + 20]) {
      const places = move(spot(a));
      const { floors } = planOf(ELL, places);
      expect(places.kept).toHaveLength(2);
      expect(floors[0].homes.filter((h) => h.kept)).toHaveLength(2);
      for (const h of floors[0].homes) expect(h.areaM2).toBeGreaterThan(36);
      expect(areaOf(floors[0])).toBeCloseTo(whole, 0);
    }
    const nudged = planOf(ELL, move(spot(home.a1 + 1))).floors[0];
    expect(Math.abs(along(spot(same(nudged, home.label).a1)) - home.a1 - 1)).toBeLessThan(0.3);
    const again = wallMover(planOf(ELL, move(spot(home.a1 + 1))), move(spot(home.a1 + 1)), nudged, same(nudged, home.label), besideHome(nudged, same(nudged, home.label), 'end')!)(spot(home.a1));
    expect(again.kept).toHaveLength(2);
  });

  it('keeps a stair off a locked home, and says when a home no longer fits', () => {
    const held = locked(plan, undefined, floor, home);
    const pushed = planOf(ELL, { ...held, cores: plan.cores.map((c) => (c.lift ? { ...c, at: home.label } : c)) });
    expect(same(pushed.floors[0], home.label).kept).toBe(true);
    expect(planOf([[0, 0], [20, 0], [20, 17], [0, 17]], { kept: [[at(60, 4), at(70, 4)]] }).dropped).toBe(1);
  });
});

describe('mix and sizes', () => {
  it('moves the mix towards what was asked for', () => {
    for (const mix of [{ studio: 20, two: 50 }, { one: 0 }, { three: 40 }, { studio: 100 }] as Layout['mix'][]) {
      const before = planOf(ELL).floors;
      const { floors } = planOf(ELL, { mix });
      const miss = (list: FloorPlan[]) => Object.entries(mix!).reduce((sum, [kind, n]) => sum + Math.abs(share(list, kind) - n / 100), 0);
      expect(miss(floors)).toBeLessThan(0.2);
      expect(miss(floors)).toBeLessThanOrEqual(miss(before));
      expect(floors[0].escapes).toBe(true);
      expect(areaOf(floors[0])).toBeCloseTo(45 * 17 + 17 * 23, 0);
    }
  });

  it('holds every home to the smallest size asked for', () => {
    const minM2 = { studio: 45, one: 60, two: 85, three: 110 };
    for (const f of planOf(ELL, { minM2 }).floors) for (const h of f.homes) expect(h.areaM2).toBeGreaterThanOrEqual(minM2[h.kind] * 0.98);
    expect(sizesFor({ minM2: { one: 100 } })[1].idealM2).toBeCloseTo(110);
  });

  it('scales shares that cannot add to 100', () => {
    expect(targetsOf({ mix: { studio: 20 } })).toEqual({ targets: { studio: 0.2 }, total: 20, scaled: false });
    expect(targetsOf({ mix: { studio: 100, one: 100 } })).toEqual({ targets: { studio: 0.5, one: 0.5 }, total: 200, scaled: true });
    expect(targetsOf({ mix: { studio: 0, one: 0, two: 0, three: 0 } })).toBeNull();
    expect(tidyLayout({ cores: [], mix: { studio: undefined } })).toBeUndefined();
  });
});

describe('layout history', () => {
  it('undoes a move with the tool still on, and typing as one step', () => {
    const idle = { kind: 'idle', buildingType: 'multi-storey-apartment', mode: 'freehand' } as const;
    const ring = ringAt(BAR);
    const run = (d: typeof initialDesign, ...actions: DesignAction[]) => actions.reduce(designReducer, d);
    const built = run({ ...initialDesign, sketch: idle, settled: idle }, { type: 'strokeStart', point: ring[0] }, { type: 'strokeEnd', outline: { ring, curved: false } });
    const moved = run(built, { type: 'startArrange' }, { type: 'setPlaces', places: { corridors: [at(25, 1)] } });
    expect(moved.sketch).toMatchObject({ arranging: true, layout: { corridors: [at(25, 1)] } });
    const back = run(moved, { type: 'undo' });
    expect(back.sketch).toMatchObject({ arranging: true });
    expect(back.sketch).not.toHaveProperty('layout');
    const typed = run(moved, { type: 'setMix', mix: { mix: { one: 5 } } }, { type: 'setMix', mix: { mix: { one: 50 } } });
    expect(typed.sketch).toMatchObject({ layout: { corridors: [at(25, 1)], mix: { one: 50 } } });
    expect(run(typed, { type: 'undo' }).sketch).toMatchObject({ layout: { corridors: [at(25, 1)] } });
    expect(run(typed, { type: 'undo' }).sketch).not.toHaveProperty('layout.mix');
    expect(run(moved, { type: 'startSplit' }).sketch).not.toHaveProperty('arranging');
  });
});

describe('arranging a building with step-backs and other uses', () => {
  const ring = ringAt([[0, 0], [60, 0], [60, 20], [0, 20]]);
  const split = addCut({ storeys: 6 }, { path: '', cut: [at(30, 0), at(30, 20)] });
  const tiers = tiersOf(ring, split, [{ from: 5, depthM: 3 }]);
  const west = blocksOf(ring, split).find((b) => insideRing(at(10, 10), b.ring))!.path;
  const uses = [{ floor: 1, use: 'shops' as const }, { floor: 2, block: west, use: 'offices' as const }];
  const build = (layout?: Layout) => {
    const plan = planApartments(ring, tiers, { usualM: 3, own: { 1: 4 } }, layout);
    if (plan.kind !== 'ok') throw new Error(plan.reason);
    return { plan, floors: openEntrances(plan, undefined, 180, uses).floors };
  };
  const on = (floors: FloorPlan[], n: number) => floors.find((f) => f.from <= n && f.to >= n)!;

  it('holds a locked home on every floor of homes, and gives way to shops and offices', () => {
    const { plan, floors } = build();
    const third = on(floors, 3);
    const spot = (x: number) => third.homes.filter((h) => insideRing(h.label, ringAt([[x, 0], [x + 30, 0], [x + 30, 20], [x, 20]])))[1];
    for (const [x, homesOnSecond] of [[0, false], [30, true]] as const) {
      const home = spot(x);
      const held = build(locked(plan, undefined, third, home));
      const same = (n: number) => on(held.floors, n).homes.filter((h) => h.kept).map((h) => Math.round(h.areaM2));
      expect([3, 4].map(same)).toEqual([[Math.round(home.areaM2)], [Math.round(home.areaM2)]]);
      expect(same(2)).toEqual(homesOnSecond ? [Math.round(home.areaM2)] : []);
      expect(on(held.floors, 1).uses).toEqual(['shops']);
      expect(on(held.floors, 2).uses).toContain('offices');
      expect(held.plan.dropped).toBe(0);
      for (const n of [1, 2, 3, 6]) expect(areaOfAll(on(held.floors, n))).toBeCloseTo(n > 4 ? 54 * 14 : 1200, 0);
    }
  });

  it('keeps your own smallest sizes on the floors that share with offices', () => {
    const { floors } = build({ minM2: { studio: 60, one: 60, two: 90, three: 110 } });
    expect(on(floors, 2).homes.length).toBeGreaterThan(0);
    for (const h of floors.flatMap((f) => f.homes)) expect(h.areaM2).toBeGreaterThan(58);
  });
});
