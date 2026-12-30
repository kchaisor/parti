import { describe, expect, it } from 'vitest';
import { STAIR } from './apartmentRules';
import { planApartments } from './apartments';
import type { Block } from './blocks';
import { climbsFrom } from './coreHeads';
import { localProjector, type Metres } from './projection';
import { FLIGHT_M, INSIDE, STEP, inStair, stairDrawing, stepsFor } from './stairSteps';
import { ORIGIN, ringAt } from './testGeo';

const { project } = localProjector(ORIGIN);
const rect = (x0: number, y0: number, x1: number, y1: number): Metres[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const HEIGHTS = Array.from({ length: 56 }, (_, i) => 2.4 + i * 0.1);

describe('steps', () => {
  it('climb the whole floor, within the limits, with room for both landings', () => {
    for (const h of HEIGHTS) {
      const s = stepsFor(h)!;
      expect(s, `${h}`).not.toBeNull();
      expect(s.flights * s.risers * s.riserM).toBeCloseTo(h, 9);
      expect(s.flights % 2).toBe(0);
      expect(s.riserM).toBeGreaterThanOrEqual(STEP.riserMinM);
      expect(s.riserM).toBeLessThanOrEqual(STEP.riserMaxM + 1e-9);
      expect(s.goingM).toBeGreaterThanOrEqual(STEP.goingMinM - 1e-6);
      expect(2 * s.riserM + s.goingM).toBeGreaterThanOrEqual(STEP.slopeMinM);
      expect(2 * s.riserM + s.goingM).toBeLessThanOrEqual(STEP.slopeMaxM);
      expect(s.risers).toBeLessThanOrEqual(STEP.flightMaxRisers);
      expect(s.v1 - s.v0).toBeCloseTo((s.risers - 1) * s.goingM, 9);
      expect(s.v0 - INSIDE.v0).toBeGreaterThanOrEqual(FLIGHT_M - 1e-6);
      expect(INSIDE.v1 - s.v1).toBeGreaterThanOrEqual(FLIGHT_M - 1e-6);
      // Head height under the turn above.
      expect((h * 2) / s.flights).toBeGreaterThan(2.2);
    }
    expect(FLIGHT_M).toBeGreaterThanOrEqual(1);
  });

  it('are 16 at 187.5 mm for a 3 m floor, and go round twice for a very tall one', () => {
    expect(stepsFor(3)).toMatchObject({ flights: 2, risers: 8, riserM: 0.1875 });
    expect(stepsFor(6)!.flights).toBe(4);
  });

  it('are left out where a floor is too low for them', () => {
    for (const h of [0, -1, NaN, Infinity, 0.3]) expect(stepsFor(h)).toBeNull();
  });
});

describe('the drawing of a stair', () => {
  const s = stepsFor(3)!;
  it('stays inside the stair', () => {
    for (const door of ['end', 'side'] as const)
      for (const [up, down] of [[s, s], [s, null], [null, s], [stepsFor(4), s], [s, stepsFor(4)], [null, null]] as const) {
        const d = stairDrawing(up, down, door);
        for (const [u, v] of [...d.outline, ...d.treads, ...d.arrows].flat().concat(d.labels.map((l) => l.at))) {
          expect(u).toBeGreaterThanOrEqual(0);
          expect(u).toBeLessThanOrEqual(STAIR.widthM);
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(INSIDE.v1);
        }
      }
  });

  it('shows only the way up on the ground floor, and only the way down where the stair stops', () => {
    const words = (d: ReturnType<typeof stairDrawing>) => d.labels.map((l) => l.text);
    expect(words(stairDrawing(s, null, 'end'))).toEqual(['UP']);
    expect(words(stairDrawing(s, s, 'end'))).toEqual(['UP', 'DN']);
    expect(words(stairDrawing(null, s, 'end'))).toEqual(['DN']);
    expect(stairDrawing(null, s, 'end').treads).toHaveLength(2 * s.risers);
  });
});

describe('stairs in a building', () => {
  const tiers = [{ path: '', ring: ringAt(rect(0, 0, 40, 18)), storeys: 4, from: 1 }];
  const plans = [undefined, { access: 'stairs' as const }, { cores: [{ at: ringAt(rect(12, 11, 13, 12))[0], lift: true, turn: { liftDeg: 90, along: true } }] }].map((layout) => {
    const depth = layout?.access ? 14 : 18;
    const block = { ...tiers[0], ring: ringAt(rect(0, 0, 40, depth)) };
    const plan = planApartments(block.ring, [block] as unknown as Block[], 3, layout as never);
    if (plan.kind !== 'ok') throw new Error(plan.reason);
    return { plan, block };
  });

  it('open onto the corridor', () => {
    const doors = new Set<string>();
    for (const { plan } of plans)
      for (const f of plan.floors)
        for (const c of f.cores) {
          doors.add(c.doorOn);
          // Just outside the middle of the doorway.
          const [x, y] = project(inStair(c.stair)(c.doorOn === 'end' ? [INSIDE.u1 - 0.45, -0.3] : [-0.3, INSIDE.v0 + 0.45]));
          const on = f.corridors.some((k) => {
            const p = k.map(project);
            const [xs, ys] = [p.map((q) => q[0]), p.map((q) => q[1])];
            return x > Math.min(...xs) && x < Math.max(...xs) && y > Math.min(...ys) && y < Math.max(...ys);
          });
          expect(on).toBe(true);
        }
    expect(doors).toEqual(new Set(['end', 'side']));
  });

  it('name only the floor behind them that is too shallow for a room', () => {
    const shallow = ringAt(rect(0, 0, 40, 9.8));
    const plan = planApartments(shallow, [{ ...tiers[0], ring: shallow }] as unknown as Block[], 3);
    if (plan.kind !== 'ok') throw new Error(plan.reason);
    for (const c of plan.floors[0].cores) {
      const ys = c.services!.map((p) => project(p)[1]);
      expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(9.8 - 1.5 - STAIR.depthM, 1);
    }
    expect(plans[1].plan.floors[0].cores.every((c) => c.services === null)).toBe(true);
  });

  it('go on up to the roof, but stop under floors that leave them out', () => {
    const { plan, block } = plans[0];
    const ring = plan.floors[0].cores[0].ring;
    for (const floor of [1, 4]) expect(climbsFrom(floor, ring, plan.floors, [block])).toBe(true);
    expect(climbsFrom(4, ring, plan.floors, [block, { ...block, from: 5, storeys: 7 }])).toBe(false);
  });
});
