import { describe, expect, it } from 'vitest';
import type { Position } from '../geo';
import { planApartments } from './apartments';
import { designReducer, initialDesign, type Design, type DesignAction } from './design';
import { localProjector } from './projection';
import { builtAreaM2, cutoutsOf, openingAt, openingPlace, openingSize, type Opening } from './openings';
import { designKey, readDesign } from './savedBuilding';
import { designOf, type Closed } from './state';
import { EFFORT } from './stairs';
import { tiersOf } from './stepBacks';
import { openingFigures, suggestOpenings, type OpeningQuery } from './suggestOpenings';
import { faultsOf } from './testAudit';
import { ORIGIN, parcelRect, ringAt } from './testGeo';
import { rng } from './testShapes';

const run = (actions: DesignAction[], from: Design = initialDesign) => actions.reduce(designReducer, from);
const closed = (d: Design): Closed => {
  if (d.sketch.kind !== 'closed') throw new Error(d.sketch.kind);
  return d.sketch;
};
const block = ringAt([[0, 0], [60, 0], [60, 30], [0, 30]]);
const cut = (ring: Position[], x0: number, y0: number, x1: number, y1: number): Opening => openingAt(ring, { x0, x1, y0, y1 })!;
const drawn = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: 'multi-storey-apartment' }, { type: 'setMode', mode: 'polyline' }, ...block.map((point): DesignAction => ({ type: 'addVertex', point })), { type: 'finish' }]);
const ring = closed(drawn).ring;
const floorM2 = (d: Design) => builtAreaM2(closed(d).ring, closed(d).openings);

/** The L-shaped building in the screenshot Kelvin sent, 5 storeys. */
const L = ringAt([[0, 0], [65.7, 0], [65.7, 21.7], [30.4, 21.7], [30.4, 32.6], [0, 32.6]]);
const query = (r: Position[], storeys = 5): OpeningQuery => ({ ring: r, split: { storeys }, heights: 3.1, streetDeg: null });

describe('openings in a design', () => {
  it('adds, changes and removes one, each undone in one step', () => {
    const added = run([{ type: 'addOpening', opening: cut(ring, 20, 10, 30, 20) }], drawn);
    expect(floorM2(added)).toBeCloseTo(1700, 0);
    const changed = run([{ type: 'changeOpening', index: 0, opening: cut(ring, 20, 10, 32, 20) }, { type: 'changeOpening', index: 0, opening: cut(ring, 20, 10, 35, 20) }], added);
    expect(floorM2(changed)).toBeCloseTo(1650, 0);
    expect(floorM2(run([{ type: 'undo' }], changed))).toBeCloseTo(1700, 0);
    const removed = run([{ type: 'removeOpening', index: 0 }], changed);
    expect(closed(removed)).not.toHaveProperty('openings');
    expect(floorM2(run([{ type: 'undo' }], removed))).toBeCloseTo(1650, 0);
  });

  it('turns with the building', () => {
    const added = run([{ type: 'addOpening', opening: cut(ring, 20, 10, 30, 22) }], drawn);
    const turned = run([{ type: 'startPlacing' }, { type: 'turnBuilding', byDeg: 15, parcel: parcelRect(-50, -50, 150, 150) }], added);
    expect(closed(turned).ring[1]).not.toEqual(ring[1]);
    expect(floorM2(turned)).toBeCloseTo(1680, 0);
    const { alongM, acrossM } = openingSize(closed(turned).ring, closed(turned).openings![0]);
    expect([alongM, acrossM].map(Math.round)).toEqual([10, 12]);
  });

  it('is saved and read back, and tells two options apart', () => {
    const added = designOf(run([{ type: 'addOpening', opening: cut(ring, 20, 0, 30, 10) }], drawn).sketch)!;
    expect(readDesign(JSON.parse(JSON.stringify(added)))).toEqual(added);
    expect(designKey(added)).not.toBe(designKey(designOf(drawn.sketch)!));
    expect(readDesign({ ...added, openings: [{ ring: [[1, 2]] }] })).toBeNull();
  });

  it('says where it sits', () => {
    const { project } = localProjector(ORIGIN);
    expect(openingPlace(ring, cut(ring, 25, 10, 35, 20))).toBe('in the middle');
    const east = cut(ring, 48, 10, 58, 20);
    expect(project(east.ring[0])[0]).toBeGreaterThan(30);
    expect(openingPlace(ring, east)).toBe('23 m east of the middle');
  });
});

describe('apartments round openings', () => {
  const faults = (r: Position[], openings: Opening[], effort = EFFORT.full) => {
    const plan = planApartments(r, tiersOf(r, { storeys: 5 }, undefined, openings), 3.1, {}, effort, cutoutsOf(r, openings));
    return plan.kind === 'none' ? [plan.reason] : plan.floors.flatMap(faultsOf);
  };

  it('brings the L-shaped building past 40% of homes with air from two sides, with no less home floor', () => {
    const o = cut(L, 22.5, 6, 31.5, 15);
    const [now, after] = [openingFigures(query(L), undefined), openingFigures(query(L), [o])];
    expect(faults(L, [o])).toEqual([]);
    expect(now.air).toBeLessThan(0.4);
    expect(after.air).toBeGreaterThanOrEqual(0.4);
    expect(after.netM2).toBeGreaterThanOrEqual(now.netM2);
    expect(after.gfaM2).toBeCloseTo(now.gfaM2 - 5 * 81, 0);
  });

  it('copes with corridors that would land almost on top of each other', () => {
    // Two wings once put corridors 2 cm apart here, and the link between them had no size.
    const shape = ringAt([[0, 0], [65.63, 0], [65.63, 21.75], [30.36, 21.75], [30.36, 32.68], [0, 32.68]]);
    expect(faults(shape, [cut(shape, 38.99, 12, 47.99, 21.75)])).toEqual([]);
  });

  it('has no faults with openings anywhere', () => {
    const rand = rng(11);
    for (let n = 0; n < 8; n++) {
      const [w, d, w2, d2] = [50 + rand() * 25, 18 + rand() * 8, 18 + rand() * 14, 28 + rand() * 14];
      const shape = ringAt([[0, 0], [w, 0], [w, d], [w2, d], [w2, d2], [0, d2]]);
      const [x, y] = [rand() * w - 3, rand() * d2 - 3];
      const o = openingAt(shape, { x0: x, x1: x + 6 + rand() * 7, y0: y, y1: y + 6 + rand() * 7 });
      if (o) expect(faults(shape, [o], EFFORT.draft)).toEqual([]);
    }
  }, 30_000);
});

describe('suggesting an opening', () => {
  // Made-up figures, so the choice is tested and not the layout.
  const now = { homes: 50, netM2: 5000, gfaM2: 7000, air: 0.3, escapes: true };

  it('picks the most home floor and the most air, and measures the finalists in full', async () => {
    const full: string[] = [];
    const { ideas } = await suggestOpenings(query(block), (openings, effort) => {
      if (!openings) return now;
      const { x0, y0 } = openingSize(ring, openings[0]).box;
      if (effort === 'full') full.push(`${x0},${y0}`);
      return { ...now, netM2: 5200 - Math.abs(x0 - 12) * 10, air: 0.45 - Math.abs(x0 - 36) / 100 };
    });
    expect(ideas.map((i) => i.aims)).toEqual([['floor'], ['air']]);
    expect(ideas[0].after.netM2).toBeGreaterThan(now.netM2);
    expect(ideas[0].after.netM2).toBeGreaterThan(ideas[1].after.netM2);
    expect(ideas[1].after.air).toBeGreaterThanOrEqual(0.4);
    expect(full.length).toBeGreaterThan(0);
  });

  it('suggests nothing when nothing helps, or when a stair would be too far', async () => {
    expect((await suggestOpenings(query(block), () => now)).ideas).toEqual([]);
    expect((await suggestOpenings(query(block), (o) => (o ? { ...now, netM2: 9000, air: 0.9, escapes: false } : now))).ideas).toEqual([]);
  });

  it('passes a failure on', async () => {
    await expect(suggestOpenings(query(block), () => Promise.reject(new Error('worker')))).rejects.toThrow('worker');
  });
});
