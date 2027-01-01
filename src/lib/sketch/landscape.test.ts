import { describe, expect, it } from 'vitest';
import type { PolygonGeometry, Position } from '../geo';
import { insideRing } from './clip';
import { TREE_SIZES, areaAt, type Grounds } from './grounds';
import { GARDEN_STYLES, buriedTrees, canPlant, countsAsKept, gardenIdeas, groundFigures, suggestGrounds, type ToSuggest } from './landscape';
import { polygonAreaM2 } from './measure';
import { localProjector } from './projection';
import { canopyRule, codeFor } from './standards';
import { parcelEdges } from './streetEdge';
import { at, parcelRect, ringAt } from './testGeo';

/** A 20 x 40 m lot with a 12 x 20 m building in the middle, on a street along its south side. */
const parcel = parcelRect(0, 0, 20, 40) as PolygonGeometry;
const building = ringAt([[4, 10], [16, 10], [16, 30], [4, 30]]);
const edges = parcelEdges(parcel, []).map((e) => ({ ...e, street: Math.abs(e.facingDeg - 180) < 1 }));
const lot: ToSuggest = { parcel, built: [building], footprintsM2: [240], existing: [], standing: [], edges, doors: [at(10, 10)], easements: [], canopyNeedM2: 80 };
const metres = (p: Position) => localProjector(at(0, 0)).project(p);

describe('measuring the open ground', () => {
  it('splits the open ground by what is drawn, the top piece counting', () => {
    const grounds: Grounds = { areas: [{ kind: 'lawn', ring: ringAt([[0, 0], [20, 0], [20, 40], [0, 40]]) }, { kind: 'paving', ring: ringAt([[0, 0], [10, 0], [10, 5], [0, 5]]) }] };
    const f = groundFigures(lot, grounds);
    expect(f.openM2).toBeCloseTo(560, 0);
    expect(f.byKind.paving).toBeCloseTo(50, -1);
    expect(f.byKind.lawn + f.byKind.paving + f.byKind.planting + f.bareM2).toBeCloseTo(f.openM2, 3);
    expect(f.bareM2).toBe(0);
  });

  it('counts overlapping crowns once, and none past the boundary', () => {
    const one = groundFigures(lot, { trees: [{ at: at(10, 35), size: 'medium' }] }).canopyM2;
    expect(one).toBeGreaterThan(47);
    expect(one).toBeLessThan(54);
    expect(groundFigures(lot, { trees: [{ at: at(10, 35), size: 'medium' }, { at: at(10, 35), size: 'small' }] }).canopyM2).toBeCloseTo(one, 5);
    expect(groundFigures(lot, { trees: [{ at: at(0.01, 35), size: 'medium' }] }).canopyM2).toBeCloseTo(one / 2, -1);
  });

  it('leaves out a tree a building stands on, and counts a mapped one', () => {
    const trees = [{ at: at(10, 20), size: 'large' as const }];
    expect(buriedTrees(trees, lot)).toEqual([0]);
    expect(groundFigures(lot, { trees }).canopyM2).toBe(0);
    expect(groundFigures({ ...lot, existing: [{ at: at(10, 35), canopyRadiusM: 4, heightM: 9, year: null }] }, { trees }).canopyM2).toBeGreaterThan(40);
  });

  it('counts a kept tree only when it is 5 m high and 4 m from the building', () => {
    const tree = { at: at(10, 35), canopyRadiusM: 3, heightM: 6, year: null };
    expect([tree, { ...tree, heightM: 4 }, { ...tree, at: at(10, 33) }, { ...tree, at: at(10, 20) }].map((t) => countsAsKept(t, lot))).toEqual([true, false, false, false]);
  });

  it('plants on open ground only', () => {
    expect([at(10, 35), at(10, 20), at(30, 20)].map((p) => canPlant(lot, p))).toEqual([true, false, false]);
  });
});

describe('suggesting landscaping', () => {
  const made = suggestGrounds(lot)!;
  it('reaches the canopy asked for, with a tree in the front garden', () => {
    expect(groundFigures(lot, made).canopyM2).toBeGreaterThanOrEqual(80);
    expect(made.trees!.some((t) => metres(t.at)[1] < 10)).toBe(true);
  });

  it('keeps every crown clear of the walls, and every trunk on the lot', () => {
    for (const t of made.trees!) {
      const [x, y] = metres(t.at);
      expect(canPlant(lot, t.at)).toBe(true);
      const away = Math.hypot(Math.max(4 - x, 0, x - 16), Math.max(10 - y, 0, y - 30));
      expect(away).toBeGreaterThanOrEqual(TREE_SIZES[t.size].canopyM / 2 - 0.01);
    }
  });

  it('lays lawn first, then beds off the street, then a path from the door to the street', () => {
    expect(made.areas![0].kind).toBe('lawn');
    expect(polygonAreaM2(made.areas![0].ring)).toBeCloseTo(800, 0);
    const beds = made.areas!.filter((a) => a.kind === 'planting');
    expect(beds.length).toBeGreaterThanOrEqual(3);
    for (const b of beds) expect(Math.max(...b.ring.map((p) => metres(p)[1]))).toBeGreaterThan(1.6);
    const paths = made.areas!.filter((a) => a.kind === 'paving');
    expect(paths).toHaveLength(1);
    expect(polygonAreaM2(paths[0].ring)).toBeCloseTo(15, 0);
    expect(areaAt(made, at(10, 5))).toBe(made.areas!.length - 1);
  });

  it('leaves a path out when a building is in its way', () => {
    expect(suggestGrounds({ ...lot, doors: [at(10, 30)] })!.areas!.some((a) => a.kind === 'paving')).toBe(false);
  });

  it('plants nothing but the front tree when the trees already there are enough, and keeps off easements', () => {
    const existing = [{ at: at(10, 35), canopyRadiusM: 6, heightM: 12, year: null }];
    expect(suggestGrounds({ ...lot, existing, standing: existing })!.trees).toHaveLength(1);
    const along = suggestGrounds({ ...lot, easements: [ringAt([[0, 35], [20, 35]])] })!;
    for (const t of along.trees!) expect(Math.abs(metres(t.at)[1] - 35)).toBeGreaterThanOrEqual(1.99);
  });

  it('stops when there is no room, and is quick on a big lot', () => {
    expect(suggestGrounds({ ...lot, built: [ringAt([[0, 0], [20, 0], [20, 40], [0, 40]])], footprintsM2: [800] })!.trees ?? []).toEqual([]);
    const big = parcelRect(0, 0, 150, 130) as PolygonGeometry;
    const start = performance.now();
    gardenIdeas({ ...lot, parcel: big, edges: parcelEdges(big, []), canopyNeedM2: 3900 });
    expect(performance.now() - start).toBeLessThan(3000);
  });
});

describe('offering several layouts', () => {
  const ideas = gardenIdeas(lot);
  it('offers all four where there is room, each different and each meeting the canopy', () => {
    expect(ideas.map((i) => i.style)).toEqual(Object.keys(GARDEN_STYLES));
    for (const i of ideas) expect(i.figures.canopyM2, i.style).toBeGreaterThanOrEqual(80);
    const by = Object.fromEntries(ideas.map((i) => [i.style, i]));
    expect(by.woodland.figures.byKind.planting).toBeGreaterThan(by.lawn.figures.byKind.planting * 2);
    expect(by.woodland.figures.canopyM2).toBeGreaterThan(by.lawn.figures.canopyM2 * 1.4);
    expect(by.terrace.figures.byKind.paving).toBeGreaterThan(by.lawn.figures.byKind.paving + 30);
    expect(by.rows.grounds.trees!.filter((t) => t.size === 'small').length).toBeGreaterThanOrEqual(6);
  });

  it('puts the terrace behind the building, with no tree in it or the clearing', () => {
    const terrace = ideas.find((i) => i.style === 'terrace')!.grounds.areas!.find((a) => a.kind === 'paving')!;
    expect(Math.min(...terrace.ring.map((p) => metres(p)[1]))).toBeCloseTo(30, 1);
    for (const { grounds } of ideas) for (const t of grounds.trees!) expect(canPlant(lot, t.at)).toBe(true);
    for (const style of ['terrace', 'woodland']) {
      const { areas, trees } = ideas.find((i) => i.style === style)!.grounds;
      const kind = style === 'terrace' ? 'paving' : 'lawn';
      for (const t of trees!) expect(areas![areaAt({ areas }, t.at)!].kind).not.toBe(kind);
    }
  });

  it('keeps the terrace off a tree already there', () => {
    const standing = [{ at: at(10, 32), canopyRadiusM: 2, heightM: 4, year: null }];
    const terrace = gardenIdeas({ ...lot, standing }).find((i) => i.style === 'terrace');
    expect(terrace?.grounds.areas!.filter((a) => a.kind === 'paving' && insideRing(metres(standing[0].at), a.ring.map(metres))) ?? []).toEqual([]);
  });

  it('leaves out a layout there is no room for', () => {
    const tight = { ...lot, built: [ringAt([[2, 3], [18, 3], [18, 37], [2, 37]])], footprintsM2: [544] };
    expect(gardenIdeas(tight).map((i) => i.style)).not.toContain('terrace');
  });
});

describe('the canopy figure', () => {
  it('steps up with the lot for Clause 55, and follows Table D2 for Clause 58', () => {
    const low = codeFor('apartments', 3, 'GRZ', 900)!;
    expect([900, 1200, 2000].map((m2) => canopyRule(low, m2)!.needM2)).toEqual([90, 180, 400]);
    expect(canopyRule(codeFor('apartments', 5, 'RGZ', 1200)!, 1200)).toEqual({ needM2: 180, clause: '57.02' });
    const tall = codeFor('apartments', 9, 'RGZ', 900)!;
    expect([900, 1200, 2000, 3000].map((m2) => canopyRule(tall, m2)!.needM2)).toEqual([45, 90, 250, 450]);
  });

  it('has none for a house, where the clause counts trees', () => {
    expect(canopyRule(codeFor('house', 2, 'GRZ', 250)!, 250)).toBeNull();
  });
});
