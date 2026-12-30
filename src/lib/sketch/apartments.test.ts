import { describe, expect, it } from 'vitest';
import type { Position } from '../geo';
import { EGRESS, HOMES_PER_CORE, HOME_SIZES, homeSize, liftsFor } from './apartmentRules';
import { NOT_SQUARE, TOO_NARROW, planApartments, type FloorPlan } from './apartments';
import { apartmentStats, floorRange } from './apartmentStats';
import { addCut, blocksOf, cornerCuts, type Split } from './blocks';
import { insideRing } from './clip';
import { polygonAreaM2 } from './measure';
import { localProjector, type Metres } from './projection';
import { ORIGIN, ringAt } from './testGeo';
import { faultsOf } from './testAudit';
import { openEntrances } from './entrances';
import { autoSplit } from './autoSplit';
import { rng, rotate } from './testShapes';

const FLOOR_M = 3;
const { project } = localProjector(ORIGIN);
const rect = (w: number, d: number): Metres[] => [[0, 0], [w, 0], [w, d], [0, d]];
const ell = (w: number, d: number, t: number): Metres[] => [[0, 0], [w, 0], [w, t], [t, t], [t, d], [0, d]];

function floorsOf(pts: Metres[], split: Split | number, floorHeightM = FLOOR_M): FloorPlan[] {
  const ring = ringAt(pts);
  const plan = planApartments(ring, blocksOf(ring, typeof split === 'number' ? { storeys: split } : split), floorHeightM);
  if (plan.kind !== 'ok') throw new Error(plan.reason);
  return plan.floors;
}
const pieces = (f: FloorPlan): Position[][] => [...f.homes.map((h) => h.ring), ...f.corridors, ...f.cores.map((c) => c.ring), ...f.spare.map((s) => s.ring)];

/** Every spot on the floor belongs to exactly one home, corridor, core or leftover. */
function expectNoGaps(pts: Metres[], f: FloorPlan) {
  const parts = pieces(f).map((r) => r.map(project));
  const outline = ringAt(pts).map(project);
  expect(pieces(f).reduce((sum, r) => sum + polygonAreaM2(r), 0)).toBeCloseTo(polygonAreaM2(ringAt(pts)), 0);
  const xs = outline.map((p) => p[0]);
  const ys = outline.map((p) => p[1]);
  const rand = rng(7);
  for (let k = 0; k < 400; k++) {
    const p: Metres = [Math.min(...xs) + rand() * (Math.max(...xs) - Math.min(...xs)), Math.min(...ys) + rand() * (Math.max(...ys) - Math.min(...ys))];
    expect(parts.filter((r) => insideRing(p, r)).length).toBe(insideRing(p, outline) ? 1 : 0);
  }
}
function expectUsable(f: FloorPlan) {
  for (const h of f.homes) {
    expect(h.areaM2).toBeGreaterThanOrEqual(homeSize(h.kind).minM2 * 0.98);
    expect(h.windowWallM).toBeGreaterThanOrEqual(homeSize(h.kind).windowWallM - 0.01);
  }
}

describe('planApartments', () => {
  it('loads both sides of the corridor in a deep block and one side in a shallow one', () => {
    expect(floorsOf(rect(40, 18), 4)[0].wings.map((w) => w.loading)).toEqual(['double']);
    expect(floorsOf(rect(30, 10), 3)[0].wings.map((w) => w.loading)).toEqual(['single']);
  });

  it.each<[string, Metres[], number]>([
    ['bar', rect(40, 18), 4],
    ['single loaded bar', rect(30, 10), 3],
    ['deep block', rect(45, 28), 6],
    ['long bar', rect(80, 18), 6],
    ['L', ell(45, 40, 17), 4],
    ['turned L', rotate(ell(45, 40, 17), 33), 4],
    ['thin L', ell(40, 35, 10), 4],
    ['U', [[0, 0], [50, 0], [50, 40], [34, 40], [34, 16], [16, 16], [16, 40], [0, 40]], 5],
    ['T', [[0, 0], [50, 0], [50, 16], [33, 16], [33, 38], [17, 38], [17, 16], [0, 16]], 5],
    ['walls a little off square', [[0, 0], [42, 2], [40, 19], [-2, 17]], 5],
  ])('fills a %s with usable homes, a lift and reachable stairs', (_, pts, storeys) => {
    const [f, ...rest] = floorsOf(pts, storeys);
    expect(rest).toEqual([]);
    expect([f.from, f.to]).toEqual([1, storeys]);
    expect(f.homes.length).toBeGreaterThan(2);
    expect(f.cores.some((c) => c.lifts.length > 0)).toBe(true);
    expect(f.escapes).toBe(true);
    expectUsable(f);
    expectNoGaps(pts, f);
  });

  it('holds together for blocks of any size', () => {
    const rand = rng(3);
    for (let k = 0; k < 16; k++) {
      const pts = k % 2 ? rect(18 + rand() * 40, 8 + rand() * 18) : ell(26 + rand() * 25, 26 + rand() * 25, 8 + rand() * 11);
      const plan = planApartments(ringAt(pts), [{ path: '', ring: ringAt(pts), storeys: 5 }], FLOOR_M);
      if (plan.kind !== 'ok') continue;
      expectUsable(plan.floors[0]);
      expectNoGaps(pts, plan.floors[0]);
    }
  });

  it('gives every floor above 25 m two stairs, spaced apart', () => {
    const tower = floorsOf(rect(20, 20), 12)[0];
    expect(tower.cores.length).toBeGreaterThanOrEqual(2);
    expect(floorsOf(rect(20, 20), 5)[0].cores).toHaveLength(1);
    const [a, b] = tower.cores.map((c) => project(c.stair[0]));
    expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeGreaterThan(EGRESS.apartMinM - 6);
  });

  it('runs stairs and lifts straight down through lower blocks', () => {
    const pts = ell(45, 40, 17);
    const ring = ringAt(pts);
    let split = cornerCuts(ring, { storeys: 4 }).reduce<Split>(addCut, { storeys: 4 });
    const tall = blocksOf(ring, split)[0].path;
    const raise = (s: Split, path: string): Split => ('cut' in s ? { ...s, left: path[0] === 'L' ? raise(s.left, path.slice(1)) : s.left, right: path[0] === 'R' ? raise(s.right, path.slice(1)) : s.right } : { storeys: 7 });
    split = raise(split, tall);
    const [low, high] = floorsOf(pts, split);
    expect([low.from, low.to, high.from, high.to]).toEqual([1, 4, 5, 7]);
    for (const c of high.cores) expect(low.cores).toContainEqual(c);
    expect(high.areaM2).toBeLessThan(low.areaM2);
    expect(low.escapes && high.escapes).toBe(true);
    expectNoGaps(pts, low);
  });

  it('needs no stair or lift in a single storey', () => {
    const [f] = floorsOf(rect(30, 18), 1);
    expect(f.cores).toEqual([]);
    expect(f.homes.length).toBeGreaterThan(2);
  });

  it('says why when it cannot lay a shape out', () => {
    const none = (pts: Metres[]) => planApartments(ringAt(pts), [{ path: '', ring: ringAt(pts), storeys: 4 }], FLOOR_M);
    const circle = Array.from({ length: 16 }, (_, i): Metres => [15 * Math.cos((i * Math.PI) / 8), 15 * Math.sin((i * Math.PI) / 8)]);
    expect(none(circle)).toEqual({ kind: 'none', reason: NOT_SQUARE });
    expect(none([[0, 0], [30, 0], [15, 26]])).toEqual({ kind: 'none', reason: NOT_SQUARE });
    expect(none(rect(30, 6))).toEqual({ kind: 'none', reason: TOO_NARROW });
    expect(none(rect(8, 7.5)).kind).toBe('none');
  });
});

/** Kelvin's building of 29 Dec 2026: a wing 30 m deep, with another off its side. */
const deepL: Metres[] = [[0, 0], [65.7, 0], [65.7, 21.7], [30.4, 21.7], [30.4, 32.6], [0, 32.6]];

describe('faults an architect would send back', () => {
  const shapes: [string, Metres[], number][] = [
    ['the deep L', deepL, 5],
    ['a deep block', rect(45, 28), 6],
    ['a very deep block', rect(40, 34), 6],
    ['a fat L', [[0, 0], [50, 0], [50, 24], [28, 24], [28, 44], [0, 44]], 6],
    ['a Z', [[0, 0], [30, 0], [30, 14], [50, 14], [50, 31], [22, 31], [22, 17], [0, 17]], 5],
    ['a plus', [[16, 0], [32, 0], [32, 16], [50, 16], [50, 32], [32, 32], [32, 48], [16, 48], [16, 32], [0, 32], [0, 16], [16, 16]], 6],
    ['wings that nearly meet at a corner', [[0, 0], [25.8, 0], [25.8, 18.5], [45.8, 18.5], [45.8, 37.2], [13.8, 37.2], [13.8, 18.5], [0, 18.5]], 2],
  ];
  it.each(shapes)('has none in %s, whole or cut, level or stepped, with shops or a lobby', (_, pts, storeys) => {
    const ring = ringAt(pts);
    const cut = blocksOf(ring, autoSplit(ring, storeys, FLOOR_M) ?? { storeys });
    for (const blocks of [blocksOf(ring, { storeys }), cut, cut.map((b, i) => ({ ...b, storeys: storeys + (i % 2) }))]) {
      const plan = planApartments(ring, blocks, FLOOR_M);
      if (plan.kind !== 'ok') throw new Error(plan.reason);
      const floors = [...plan.floors, ...openEntrances(plan, undefined, 180).floors, ...openEntrances(plan, undefined, 90, [{ floor: 1, use: 'shops' }]).floors];
      expect(floors.map(faultsOf)).toEqual(floors.map(() => []));
      const numbers = plan.floors.flatMap((f) => f.homes.map((h) => h.number));
      expect(new Set(numbers).size).toBe(numbers.length);
    }
  }, 30_000);

  it('wastes little of a deep wing: corridors go in pairs, with the lifts and stairs in the dark between', () => {
    const [f] = floorsOf(deepL, 5);
    expect(f.homes.reduce((sum, h) => sum + h.areaM2, 0) / f.areaM2).toBeGreaterThan(0.77);
    expect(f.spare.filter((s) => !s.storage).reduce((sum, s) => sum + s.areaM2, 0)).toBeLessThan(0.02 * f.areaM2);
    const [deep] = floorsOf(rect(45, 28), 6);
    expect(deep.wings.filter((w) => w.twin)).toHaveLength(2);
    expect(deep.wings.filter((w) => w.link)).toHaveLength(1);
  });

  it('lays out the same plan again from its own stairs', () => {
    const ring = ringAt(deepL);
    const blocks = blocksOf(ring, { storeys: 5 });
    const first = planApartments(ring, blocks, FLOOR_M);
    if (first.kind !== 'ok') throw new Error(first.reason);
    expect(planApartments(ring, blocks, FLOOR_M, { cores: first.cores })).toMatchObject({ kind: 'ok', stairs: first.stairs, floors: [{ homes: first.floors[0].homes.map((h) => ({ kind: h.kind })) }] });
  });
});

describe('lift cores and air from two sides', () => {
  const liftCores = (f: FloorPlan) => f.cores.filter((c) => c.lifts.length > 0).length;

  it.each<[string, Metres[], number]>([['long bar', rect(60, 18), 5], ['deep block', rect(45, 28), 6], ['L', ell(45, 40, 17), 4], ['wide L', [[0, 0], [65.7, 0], [65.7, 21.7], [30.4, 21.7], [30.4, 32.6], [0, 32.6]], 5]])('gives a big floor more than one lift core: %s', (_, pts, storeys) => {
    const [f] = floorsOf(pts, storeys);
    expect(liftCores(f)).toBeGreaterThan(1);
    expect(f.homes.length / liftCores(f)).toBeLessThanOrEqual(HOMES_PER_CORE + 1);
    expect(faultsOf(f)).toEqual([]);
  });

  it('keeps one lift core on a small floor', () => {
    expect(liftCores(floorsOf(rect(24, 17), 4)[0])).toBe(1);
    expect(liftCores(floorsOf(rect(40, 18), 4)[0])).toBe(1);
  });

  it('counts corner homes as cross ventilated, and not the ones between them', () => {
    const [f] = floorsOf(rect(60, 18), 5);
    const outline = ringAt(rect(60, 18)).map(project);
    const [left, right] = [Math.min(...outline.map((p) => p[0])), Math.max(...outline.map((p) => p[0]))];
    for (const h of f.homes) {
      const xs = h.ring.map((p) => project(p)[0]);
      expect(h.crossVentilated).toBe(Math.min(...xs) < left + 0.1 || Math.max(...xs) > right - 0.1);
    }
    expect(apartmentStats([f]).crossVentilated).toBeCloseTo(4 / f.homes.length, 5);
  });

  it('gives the same plan whatever the rounding in the last digits', () => {
    const ring = ringAt([[0, 0], [65.7, 0], [65.7, 21.7], [30.4, 21.7], [30.4, 32.6], [0, 32.6]]);
    const homesOf = (r: Position[]) => {
      const plan = planApartments(r, blocksOf(r, { storeys: 5 }), FLOOR_M);
      return plan.kind === 'ok' ? plan.floors[0].homes.map((h) => [h.kind, Math.round(h.areaM2)]) : null;
    };
    const plain = homesOf(ring);
    expect(plain).not.toBeNull();
    for (const nudge of [1, 2, 3]) {
      expect(homesOf(ring.map(([x, y], k): Position => [x + Math.sin(nudge * 7 + k) * 1e-10, y + Math.cos(nudge * 5 + k) * 1e-10]))).toEqual(plain);
    }
  });
});

describe('apartment sizes', () => {
  it('gives the living room and each bedroom its own window', () => {
    expect(HOME_SIZES.map((h) => Number(h.windowWallM.toFixed(1)))).toEqual([3.5, 6.7, 10.2, 13.4]);
  });
  it('adds lifts for height and for more homes', () => {
    expect([liftsFor(4, 700), liftsFor(8, 700), liftsFor(14, 700), liftsFor(5, 1500)]).toEqual([1, 2, 3, 2]);
  });
});

describe('apartmentStats', () => {
  it('counts every floor', () => {
    const [f] = floorsOf(rect(40, 18), 4);
    const stats = apartmentStats([f]);
    expect(stats.homes).toBe(4 * f.homes.length);
    expect(stats.mix.reduce((n, r) => n + r.count, 0)).toBe(stats.homes);
    expect(stats.netM2).toBeCloseTo(4 * f.homes.reduce((n, h) => n + h.areaM2, 0));
    expect(stats.efficiency).toBeCloseTo(stats.netM2 / (4 * 720), 2);
    expect(floorRange(f)).toBe('Floors 1–4');
  });
});
