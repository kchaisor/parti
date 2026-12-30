import { describe, expect, it } from 'vitest';
import { STAIR } from './apartmentRules';
import { BENT_STAIRS, planApartments, type ApartmentPlan } from './apartments';
import { autoSplit } from './autoSplit';
import { bandRing } from './bandLine';
import { addCut, blocksOf, cornerCuts, type Split } from './blocks';
import type { Position } from '../geo';
import type { Layout } from './layout';
import { selfIntersects, signedAreaM } from './clip';
import { openEntrances, withOneMore } from './entrances';
import { besideHome, locked, turnedCore, wallMover } from './places';
import { pointSegmentDistance, polygonAreaM2 } from './measure';
import { localProjector, type Metres } from './projection';
import { faultsOf, partsOf } from './testAudit';
import { ORIGIN, ringAt } from './testGeo';
import { rng } from './testShapes';
import { unfold } from './unfold';

const { project } = localProjector(ORIGIN);
type Built = Extract<ApartmentPlan, { kind: 'ok' }>;
const built = (plan: ApartmentPlan): Built => {
  if (plan.kind !== 'ok') throw new Error(plan.reason);
  return plan;
};
/** A line from the length of each leg and how far it turns from the last. */
const line = (legs: [number, number][], from = 0): Metres[] => {
  let [p, deg]: [Metres, number] = [[0, 0], from];
  return [p, ...legs.map(([m, turn]): Metres => {
    deg += turn;
    return (p = [p[0] + m * Math.cos((deg * Math.PI) / 180), p[1] + m * Math.sin((deg * Math.PI) / 180)]);
  })];
};
const band = (legs: [number, number][], width = 14, from = 0) => bandRing(ringAt(line(legs, from)), width)!;
/** The zigzag in Kelvin's screenshot of 30 Dec 2026, from its wall lengths. */
const zigzag = band([[19.2, 0], [20.2, -90], [11.8, -66], [21.8, 66]], 14, 10);
const whole = (storeys: number): Split => ({ storeys });
const planOf = (ring: ReturnType<typeof band>, split = whole(4)) => built(planApartments(ring, blocksOf(ring, split), 3));

function check(ring: ReturnType<typeof band>, plan: Built) {
  for (const f of plan.floors) {
    expect(faultsOf(f)).toEqual([]);
    for (const { ring: r } of [...f.homes, ...f.cores]) expect(selfIntersects(r.map(project))).toBe(false);
  }
  expect(plan.floors[0].areaM2).toBeCloseTo(polygonAreaM2(ring), 0);
}

describe('wings that meet at an angle', () => {
  it('lays out the zigzag Kelvin drew', () => {
    const plan = planOf(zigzag);
    check(zigzag, plan);
    expect(plan.floors[0].homes.length).toBeGreaterThanOrEqual(11);
    // One building, so one set of lifts and stairs serves all of it.
    expect(plan.stairs).toBeLessThanOrEqual(3);
  });

  it('cuts the zigzag into blocks along its bends', { timeout: 30_000 }, () => {
    const split = autoSplit(zigzag, 4, 3)!;
    const blocks = blocksOf(zigzag, split);
    expect(blocks.length).toBeGreaterThanOrEqual(3);
    const { seams } = unfold(zigzag.map(project))!;
    expect(seams).toHaveLength(2);
    for (const ends of seams) for (const [x, y] of ends) expect(blocks.filter((b) => b.ring.map(project).some((p) => Math.hypot(p[0] - x, p[1] - y) < 0.05)).length).toBeGreaterThanOrEqual(2);
    check(zigzag, planOf(zigzag, split));
  });

  it('cuts along the bends with At corners too', () => {
    const split = cornerCuts(band([[30, 0], [30, 50]]), whole(4)).reduce(addCut, whole(4));
    expect(blocksOf(band([[30, 0], [30, 50]]), split)).toHaveLength(2);
  });

  it.each<[string, [number, number][], number]>([
    ['a gentle bend', [[35, 0], [35, 25]], 14],
    ['a sharp bend', [[35, 0], [35, 115]], 14],
    ['a curve of short legs', [[25, 0], [20, 20], [20, 20], [25, 20]], 14],
    ['a slim wing with homes on one side', [[30, 0], [30, 40]], 8],
    ['a deep one', [[40, 0], [40, -55]], 22],
  ])('lays out %s', (_, legs, width) => {
    const ring = band(legs, width);
    check(ring, planOf(ring));
  });

  it('keeps every size true when it swings the wings out straight', () => {
    const ring = zigzag.map(project);
    const straight = unfold(ring)!;
    expect(Math.abs(signedAreaM(straight.ring))).toBeCloseTo(Math.abs(signedAreaM(ring)), 1);
    for (const p of ring) {
      const [x, y] = straight.fold(straight.unfold(p));
      expect(Math.hypot(x - p[0], y - p[1])).toBeLessThan(0.02);
    }
    expect(unfold([[0, 0], [30, 0], [30, 14], [0, 14]])).toBeNull();
    expect(unfold([[0, 0], [30, 0], [15, 26]])).toBeNull();
  });

  it('still works when one wing is wider than the next', () => {
    const { project: p, unproject } = localProjector(ORIGIN);
    // The second leg's outer wall, pulled out by 3 m.
    const [a, b, c, d, e, f] = band([[30, 0], [30, 45]]).map(p);
    const out: Metres = [3 * Math.SQRT1_2, -3 * Math.SQRT1_2];
    const slid: Metres = [e[0] + 3 * Math.SQRT2, e[1]];
    const ring = [a, b, c, [d[0] + out[0], d[1] + out[1]] as Metres, slid, f].map(unproject);
    check(ring, planOf(ring));
  });

  it('puts entrances and hand-made changes in the right place', () => {
    const plan = planOf(zigzag);
    const opened = openEntrances(plan, undefined, 0);
    expect(opened.shut).toBe(false);
    const more = openEntrances(plan, withOneMore(plan, opened.entrances)!, 0);
    expect(more.entrances).toHaveLength(2);
    expect(faultsOf(more.floors[0]).join()).toBe('');

    const floor = plan.floors[0];
    for (const home of floor.homes) {
      const held = built(planApartments(zigzag, blocksOf(zigzag, whole(4)), 3, locked(plan, undefined, floor, home)));
      expect(held.dropped).toBe(0);
    }
    const [home, other] = floor.homes.flatMap((h) => { const o = besideHome(floor, h, 'end'); return o ? [[h, o]] : []; })[0];
    const moved = built(planApartments(zigzag, blocksOf(zigzag, whole(4)), 3, wallMover(plan, undefined, floor, home, other)(other.label)));
    expect(moved.dropped).toBe(0);
    // Moving a wall by hand can put a door too far from a stair, on any building. The side bar says so.
    expect(moved.floors.flatMap(faultsOf).filter((f) => f !== 'a front door is too far from a stair')).toEqual([]);
  });

  it('still works when a corner is dragged', { timeout: 30_000 }, () => {
    const { project: p, unproject } = localProjector(ORIGIN);
    zigzag.forEach((_, i) => {
      const ring = zigzag.map((q, k) => { const [x, y] = p(q); return k === i ? unproject([x + 0.6, y - 0.8]) : q; });
      const plan = planOf(ring);
      const [floor] = plan.floors;
      expect(Math.abs(floor.areaM2 - polygonAreaM2(ring))).toBeLessThan(1);
      // A sliver can be lost where homes meet at the dragged corner: at most 0.5% of the floor.
      expect(faultsOf(floor).filter((f) => !f.includes('missing'))).toEqual([]);
      expect(Math.abs(partsOf(floor).reduce((sum, r) => sum + polygonAreaM2(r), 0) - floor.areaM2)).toBeLessThan(floor.areaM2 * 0.005);
    });
  });

  it('reads the width of a home along its wall as drawn', () => {
    const { project: p } = localProjector(ORIGIN);
    const walls = zigzag.map((q, i) => [p(q), p(zigzag[(i + 1) % zigzag.length])] as [Metres, Metres]);
    for (const h of planOf(zigzag).floors[0].homes) {
      const [a, b] = h.front!.wall.map(p);
      expect(h.front!.widthM).toBeCloseTo(Math.hypot(a[0] - b[0], a[1] - b[1]), 1);
      expect(walls.some((w) => [a, b].every((q) => pointSegmentDistance(q, w) < 0.05))).toBe(true);
    }
  });

  it.each([['the zigzag', zigzag], ['a sharp bend', band([[40, 0], [40, 110]])]])('turns every stair and lift the way its own wing runs, in %s', (_, ring) => {
    const planWith = (layout?: Layout) => planApartments(ring, blocksOf(ring, whole(4)), 3, layout);
    const middle = (r: Position[]) => r.map(project).reduce((sum, p) => [sum[0] + p[0] / r.length, sum[1] + p[1] / r.length], [0, 0]);
    const start = built(planWith());
    start.cores.forEach((core, i) => {
      if (!core.lift) return;
      const liftsAt = (plan: Built) => { const c = plan.floors[0].cores[i]; const [s, l] = [middle(c.stair), middle(c.lifts[0])]; return Math.atan2(l[0] - s[0], l[1] - s[1]); };
      const turned = built(planWith(turnedCore(start, undefined, i, planWith)!));
      expect(Math.cos(liftsAt(turned) - liftsAt(start))).toBeLessThan(0);
      expect(turned.lifts).toBe(start.lifts);
      expect(turned.floors.flatMap(faultsOf).filter((f) => !f.includes('too far from a stair'))).toEqual([]);
      const { liftDeg } = turned.cores[i].turn!;
      expect(Math.cos((liftDeg * Math.PI) / 180 - liftsAt(turned))).toBeGreaterThan(0.8);
      // Laying the building out again keeps it.
      expect(Math.cos(liftsAt(built(planWith({ cores: turned.cores }))) - liftsAt(turned))).toBeGreaterThan(0.99);
    });
  });

  it('draws every stair at its true size, with its door on the corridor', () => {
    const long = (p: Metres, q: Metres) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    const dragged = zigzag.map((q, i) => { const { project: p, unproject } = localProjector(ORIGIN); const [x, y] = p(q); return i === 8 ? unproject([x + 0.6, y - 0.8]) : q; });
    for (const ring of [zigzag, dragged, band([[40, 0], [40, 110]])]) {
      for (const f of planOf(ring).floors) for (const c of f.cores) {
        const [a, b, d, e] = c.stair.map(project);
        expect(c.stair).toHaveLength(4);
        expect([long(a, b), long(b, d), long(d, e), long(e, a)].map((m) => Math.round(m * 10) / 10)).toEqual([STAIR.widthM, STAIR.depthM, STAIR.widthM, STAIR.depthM]);
        const door: Metres = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        expect(f.corridors.some((k) => k.map(project).some((p, i, all) => pointSegmentDistance(door, [p, all[(i + 1) % all.length]]) < 0.05))).toBe(true);
      }
    }
  });

  it('says so when homes around stairs are asked for', () => {
    expect(planApartments(zigzag, blocksOf(zigzag, whole(4)), 3, { access: 'stairs' })).toEqual({ kind: 'none', reason: BENT_STAIRS });
  });

  it('leaves no faults on random lines', { timeout: 30_000 }, () => {
    const rand = rng(7);
    for (let n = 0; n < 10; ) {
      const turn = () => (rand() < 0.3 ? 90 : 5 + rand() * 70) * (rand() < 0.5 ? 1 : -1);
      const ring = band([[15 + rand() * 25, 0], [15 + rand() * 25, turn()], [15 + rand() * 25, turn()]], 12 + rand() * 8, rand() * 360);
      if (!ring) continue;
      n++;
      check(ring, planOf(ring, whole(3 + Math.floor(rand() * 4))));
    }
  });
});
