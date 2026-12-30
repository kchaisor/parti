import { describe, expect, it } from 'vitest';
import type { Position } from '../geo';
import { EGRESS, HOME_SIZES, homeSize } from './apartmentRules';
import { planApartments, type ApartmentPlan } from './apartments';
import { apartmentStats } from './apartmentStats';
import { autoSplit } from './autoSplit';
import { blocksOf, type Split } from './blocks';
import { openEntrances } from './entrances';
import type { Layout } from './layout';
import type { Metres } from './projection';
import { STAIR_SPLIT, STAIR_STEPPED, STAIR_TOO_TALL, STAIR_WINGS_ONLY, canLight, outlineOf } from './stairHomes';
import { tiersOf } from './stepBacks';
import { faultsOf } from './testAudit';
import { ringAt } from './testGeo';
import { rotate } from './testShapes';

const STAIRS: Layout = { access: 'stairs' };
const rect = (w: number, d: number): Metres[] => [[0, 0], [w, 0], [w, d], [0, d]];
const ell: Metres[] = [[0, 0], [45, 0], [45, 14], [14, 14], [14, 40], [0, 40]];
const u: Metres[] = [[0, 0], [50, 0], [50, 40], [36, 40], [36, 14], [14, 14], [14, 40], [0, 40]];
const tee: Metres[] = [[0, 0], [56, 0], [56, 14], [35, 14], [35, 38], [21, 38], [21, 14], [0, 14]];

type Built = Extract<ApartmentPlan, { kind: 'ok' }>;
const planOf = (pts: Metres[], split: Split = { storeys: 5 }, layout = STAIRS) => planApartments(ringAt(pts), blocksOf(ringAt(pts), split), 3, layout);
function built(pts: Metres[], split?: Split, layout?: Layout): Built {
  const plan = planOf(pts, split, layout);
  if (plan.kind !== 'ok') throw new Error(plan.reason);
  return plan;
}

describe('homes around stairs', () => {
  it.each<[string, Metres[]]>([['a bar', rect(60, 14)], ['a deep bar', rect(50, 17.5)], ['an L', ell], ['a U', u], ['a T', tee], ['a turned L', rotate(ell, 33)]])('lays out %s with a lift, a stair and a way in for every few homes', (_, pts) => {
    const plan = built(pts);
    const { floors, entrances, shut } = openEntrances(plan, undefined, 180);
    expect(floors.flatMap(faultsOf)).toEqual([]);
    expect(shut).toBe(false);
    expect(entrances).toHaveLength(plan.stairs);
    expect(plan.lifts).toBeGreaterThanOrEqual(plan.stairs);
    expect(plan.floors[0].homes.length).toBeLessThanOrEqual(plan.stairs * 4);
    expect(plan.floors.every((f) => f.spare.length === 0)).toBe(true);
    const share = (p: Built) => apartmentStats(p.floors).crossVentilated;
    expect(share(plan)).toBeGreaterThan(0.5);
    expect(share(plan)).toBeGreaterThan(share(built(pts, undefined, {})));
  });

  it('says why when a wing is too deep, the building too tall or stepped back', () => {
    expect(planOf(rect(60, 24))).toEqual({ kind: 'none', reason: STAIR_WINGS_ONLY });
    expect(planOf(rect(60, 10))).toEqual({ kind: 'none', reason: STAIR_WINGS_ONLY });
    const most = Math.floor(EGRESS.twoStairsAboveM / 3) + 1;
    expect(planOf(rect(60, 14), { storeys: most }).kind).toBe('ok');
    expect(planOf(rect(60, 14), { storeys: most + 1 })).toEqual({ kind: 'none', reason: STAIR_TOO_TALL });
    const ring = ringAt(rect(60, 16));
    expect(planApartments(ring, tiersOf(ring, { storeys: 5 }, [{ from: 4, depthM: 2 }]), 3, STAIRS)).toEqual({ kind: 'none', reason: STAIR_STEPPED });
  });

  it('gives each block its own stairs, up to its own height', () => {
    const cut = ringAt([[30, -5], [30, 20]]) as [Position, Position];
    const plan = built(rect(60, 14), { cut, left: { storeys: 3 }, right: { storeys: 6 } });
    expect(plan.floors.map((f) => [f.from, f.to])).toEqual([[1, 3], [4, 6]]);
    expect(plan.floors[1].homes.length).toBeLessThan(plan.floors[0].homes.length);
    expect(new Set(plan.cores.map((c) => c.to))).toEqual(new Set([3, 6]));
    expect(plan.floors.flatMap(faultsOf)).toEqual([]);
  });

  it('takes shops and offices on the ground floor, and says townhouses have to wait', () => {
    const plan = built(rect(60, 14));
    for (const [use, kind] of [['shops', 'shop'], ['offices', 'office']] as const) {
      const [ground] = openEntrances(plan, undefined, 180, [{ floor: 1, use }]).floors;
      expect(ground.homes).toEqual([]);
      expect(ground.premises.length).toBeGreaterThan(3);
      expect(ground.premises.every((p) => p.kind === kind)).toBe(true);
      expect(faultsOf(ground)).toEqual([]);
    }
    const towns = openEntrances(plan, undefined, 180, [{ floor: 1, use: 'townhouses' }]);
    expect(towns.useProblem).toContain('corridor');
    expect(towns.floors[0].homes.length).toBeGreaterThan(0);
  });

  it('moves towards the mix and keeps to the smallest sizes asked for', () => {
    const share = (layout: Layout) => {
      const { homes } = built(rect(60, 14), undefined, { ...STAIRS, ...layout }).floors[0];
      return homes.filter((h) => h.kind === 'one').length / homes.length;
    };
    expect(share({ mix: { one: 80 } })).toBeGreaterThan(share({ mix: { one: 10 } }));
    expect(built(rect(60, 14), undefined, { ...STAIRS, minM2: { one: 60 } }).floors[0].homes.filter((h) => h.kind === 'one').every((h) => h.areaM2 >= 59)).toBe(true);
  });

  it('is what Auto cuts for when it is chosen', () => {
    const ring = ringAt(rect(60, 14));
    expect(planOf(rect(60, 14), autoSplit(ring, 5, 3)!)).toEqual({ kind: 'none', reason: STAIR_SPLIT });
    const split = autoSplit(ring, 5, 3, STAIRS)!;
    expect(built(rect(60, 14), split).stairs).toBeGreaterThan(1);
  }, 30_000);

  it('needs whole rooms on each outside wall', () => {
    const one = homeSize('one');
    const living = HOME_SIZES[0].windowWallM;
    expect(canLight(one, [one.windowWallM])).toBe(true);
    expect(canLight(one, [living, one.windowWallM - living])).toBe(true);
    // Enough wall in all, but the living room would be split.
    expect(canLight(one, [one.windowWallM / 2, one.windowWallM / 2])).toBe(false);
  });

  it('draws round rectangles that touch', () => {
    const ring = outlineOf([{ x0: 0, x1: 4, y0: 0, y1: 10 }, { x0: 4, x1: 7, y0: 0, y1: 5 }]);
    expect(ring).toHaveLength(6);
    expect(new Set(ring.map((p) => p.join()))).toEqual(new Set(['0,0', '7,0', '7,5', '4,5', '4,10', '0,10']));
  });
});
