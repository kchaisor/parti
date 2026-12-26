import { describe, expect, it } from 'vitest';
import { roofCollection } from '../../map/mass';
import { PLAN_COLOURS, ROOF_COLOUR } from '../../theme';
import { CORE_RISE_M } from './apartmentRules';
import { planApartments } from './apartments';
import { frontAt, type Block, type BlockView } from './blocks';
import { insideRing } from './clip';
import { coreHeads } from './coreHeads';
import { topOf, type FloorHeights } from './floors';
import type { Metres } from './projection';
import type { Tier } from './stepBacks';
import { ringAt } from './testGeo';

const rect = (x0: number, y0: number, x1: number, y1: number): Metres[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

function headsOn(outline: Metres[], tiers: Tier[], heights: FloorHeights = 3) {
  const plan = planApartments(ringAt(outline), tiers as Block[], heights);
  if (plan.kind !== 'ok') throw new Error(plan.reason);
  return { plan, heads: coreHeads(plan.floors, tiers, heights) };
}
const middle = (ring: number[][]): Metres => [ring.reduce((n, p) => n + p[0], 0) / ring.length, ring.reduce((n, p) => n + p[1], 0) / ring.length];

describe('stairs and lifts above the roof', () => {
  it('raises every core by the same amount, whatever the floor heights', () => {
    const tiers = [{ path: '', ring: ringAt(rect(0, 0, 40, 18)), storeys: 4, from: 1 }];
    for (const heights of [3, { usualM: 3.2, own: { 1: 4 } }]) {
      const { plan, heads } = headsOn(rect(0, 0, 40, 18), tiers, heights);
      expect(heads).toHaveLength(plan.floors[0].cores.length);
      for (const h of heads) expect(topOf(heights, h.storeys)).toBeCloseTo(topOf(heights, 4) + CORE_RISE_M, 6);
    }
  });

  it('starts each from its own block, and never inside a taller one', () => {
    const tiers = [
      { path: 'a', ring: ringAt(rect(0, 0, 30, 18)), storeys: 3, from: 1 },
      { path: 'b', ring: ringAt(rect(30, 0, 60, 18)), storeys: 7, from: 1 },
    ];
    const { heads } = headsOn(rect(0, 0, 60, 18), tiers);
    expect(new Set(heads.map((h) => h.path))).toContain('b');
    for (const h of heads) {
      const under = tiers.filter((t) => insideRing(middle(h.ring), t.ring));
      expect(Math.max(...under.map((t) => t.storeys))).toBe(h.from - 1);
    }
  });

  it('leaves out a core that ends under the floors above', () => {
    const low = { path: '', ring: ringAt(rect(0, 0, 40, 18)), storeys: 2, from: 1 };
    const { plan } = headsOn(rect(0, 0, 40, 18), [low]);
    expect(coreHeads(plan.floors, [low, { ...low, storeys: 5, from: 3 }], 3)).toEqual([]);
  });

  it('draws a roof over every tier with the cores through it', () => {
    const tiers = [{ path: '', ring: ringAt(rect(0, 0, 40, 18)), storeys: 4, from: 1 }];
    const { heads } = headsOn(rect(0, 0, 40, 18), tiers);
    const { features } = roofCollection([{ rings: [tiers[0].ring], storeys: 4 }], 3, heads);
    const [roof, ...cores] = features.map((f) => f.properties);
    expect([roof.colour, roof.base]).toEqual([ROOF_COLOUR, 12]);
    expect(cores).toHaveLength(heads.length);
    for (const c of cores) expect([c.colour, c.base, c.height]).toEqual([PLAN_COLOURS.core[0], 12, expect.closeTo(12 + CORE_RISE_M, 6)]);
  });
});

it('sees the taller tier on top when looking straight down', () => {
  const low: Block = { path: '', ring: ringAt(rect(0, 0, 40, 18)), storeys: 5 };
  const top: Block = { path: '', ring: ringAt(rect(3, 3, 37, 15)), storeys: 7 };
  const view = { cam: { atHeight: ({ x, y }: { x: number; y: number }) => [x, y] }, project: (p: number[]) => p, heights: 3, flat: true } as unknown as BlockView;
  const [x, y] = middle(low.ring);
  expect(frontAt([low, top], { x, y }, view)).toBe(top);
});
