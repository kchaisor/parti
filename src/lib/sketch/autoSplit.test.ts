import { describe, expect, it } from 'vitest';
import { apartmentStats } from './apartmentStats';
import { planApartments } from './apartments';
import { autoSplit, autoSplitOf } from './autoSplit';
import { blocksOf, type Split } from './blocks';
import { insideRing } from './clip';
import { designReducer, initialDesign, type Design, type DesignAction } from './design';
import { polygonAreaM2 } from './measure';
import { localProjector, type Metres } from './projection';
import { ORIGIN, ringAt } from './testGeo';
import { rotate } from './testShapes';

const { project } = localProjector(ORIGIN);
const rect = (w: number, d: number): Metres[] => [[0, 0], [w, 0], [w, d], [0, d]];
const ell = (w: number, d: number, t: number): Metres[] => [[0, 0], [w, 0], [w, t], [t, t], [t, d], [0, d]];
/** The L in Kelvin's screenshot of 26 Dec 2026. */
const drawnL: Metres[] = [[12.3, 0], [28.1, 0], [28.1, 39.8], [0, 39.8], [0, 28.1], [12.3, 28.1]];

function planOf(pts: Metres[], split: Split) {
  const ring = ringAt(pts);
  const plan = planApartments(ring, blocksOf(ring, split), 3);
  if (plan.kind !== 'ok') throw new Error(plan.reason);
  return plan;
}

describe('autoSplit', () => {
  it.each<[string, Metres[]]>([
    ['the drawn L', drawnL],
    ['a long bar', rect(60, 18)],
    ['a turned L', rotate(ell(45, 40, 17), 33)],
    ['a U', [[0, 0], [50, 0], [50, 40], [34, 40], [34, 16], [16, 16], [16, 40], [0, 40]]],
    ['a T', [[0, 0], [50, 0], [50, 16], [33, 16], [33, 38], [17, 38], [17, 16], [0, 16]]],
    ['walls a little off square', [[0, 0], [42, 2], [40, 19], [-2, 17]]],
  ])('cuts %s into blocks that each work alone with one stair and a lift', (_, pts) => {
    const ring = ringAt(pts);
    const split = autoSplit(ring, 4, 3)!;
    const blocks = blocksOf(ring, split);
    expect(blocks.length).toBeGreaterThan(1);
    expect(blocks.reduce((sum, b) => sum + polygonAreaM2(b.ring), 0)).toBeCloseTo(polygonAreaM2(ring), 0);
    for (const b of blocks) {
      const alone = planApartments(b.ring, [{ ...b, path: '' }], 3);
      expect(alone).toMatchObject({ kind: 'ok', stairs: 1, lifts: 1 });
    }
    const [cut, whole] = [planOf(pts, split), planOf(pts, { storeys: 4 })];
    expect(cut.floors.every((f) => f.escapes)).toBe(true);
    expect(apartmentStats(cut.floors).efficiency).toBeGreaterThan(apartmentStats(whole.floors).efficiency - 0.04);
  });

  it('keeps every apartment inside one block', () => {
    const split = autoSplit(ringAt(drawnL), 4, 3)!;
    const blocks = blocksOf(ringAt(drawnL), split).map((b) => b.ring.map(project));
    for (const h of planOf(drawnL, split).floors[0].homes) {
      const ring = h.ring.map(project);
      const middle: Metres = [ring.reduce((n, p) => n + p[0], 0) / ring.length, ring.reduce((n, p) => n + p[1], 0) / ring.length];
      const home = blocks.find((b) => insideRing(middle, b))!;
      const inset = ring.map((p): Metres => [p[0] + (middle[0] - p[0]) * 0.02, p[1] + (middle[1] - p[1]) * 0.02]);
      expect(inset.every((p) => insideRing(p, home))).toBe(true);
    }
  });

  it('leaves a building whole when one stair serves it, or when no cut would help', () => {
    const none = (pts: Metres[], storeys = 4) => expect(autoSplit(ringAt(pts), storeys, 3)).toBeNull();
    none(rect(20, 16));
    none(rect(50, 40));
    none(rect(30, 5));
    none([[0, 0], [40, 0], [20, 34]]);
    // Above 25 m every block needs two stairs, so cutting this one costs homes.
    none(rect(60, 18), 12);
  });
});

describe('auto split in the design', () => {
  const run = (actions: DesignAction[], from: Design = initialDesign) => actions.reduce(designReducer, from);
  const closed = (d: Design) => {
    if (d.sketch.kind !== 'closed') throw new Error(d.sketch.kind);
    return d.sketch;
  };
  const drawn = run([
    { type: 'parcelSelected' },
    { type: 'chooseType', id: 'multi-storey-apartment' },
    { type: 'strokeStart', point: ringAt(drawnL)[0] },
    { type: 'strokeEnd', outline: { ring: ringAt(drawnL), curved: false } },
  ]);
  const cut = () => ({ type: 'autoSplit', split: autoSplitOf(closed(drawn))! }) as const;

  it('is one undo step, back to one block with the building still there', () => {
    const d = run([cut()], drawn);
    expect(blocksOf(closed(d).ring, closed(d).split!).length).toBeGreaterThan(1);
    expect(closed(d).suggestions).toEqual(closed(drawn).suggestions);
    const back = closed(run([{ type: 'undo' }], d));
    expect([back.split, back.ring]).toEqual([undefined, closed(drawn).ring]);
  });

  it('does nothing the second time', () => {
    const d = run([cut()], drawn);
    expect(run([cut()], d)).toBe(d);
  });

  it('keeps heights and uses where they were when the cuts change', () => {
    const { ring } = closed(drawn);
    const { unproject } = localProjector(ORIGIN);
    // By hand: the crossbar at the top, then the leg.
    const byHand = run([{ type: 'addCuts', cuts: [{ path: '', cut: [unproject([28.1, 28.1]), unproject([12.3, 28.1])] }] }], drawn);
    const at = (d: Design, p: Metres) => blocksOf(ring, closed(d).split!).find((b) => insideRing(p, b.ring.map(project)))!;
    const [bar, leg]: Metres[] = [[5, 35], [20, 10]];
    const set = run([{ type: 'selectBlock', path: at(byHand, leg).path }, { type: 'setStoreys', value: 6 }, { type: 'setUse', floor: 1, block: at(byHand, leg).path, use: 'shops' }], byHand);
    const d = run([cut()], set);
    expect([at(d, bar).storeys, at(d, leg).storeys, closed(d).suggestions.storeys]).toEqual([4, 6, 6]);
    expect(closed(d).uses).toEqual([{ floor: 1, use: 'shops', block: at(d, leg).path }]);
  });
});
