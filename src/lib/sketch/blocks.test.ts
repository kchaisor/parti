import { describe, expect, it } from 'vitest';
import type { Position } from '../geo';
import { addCut, blockAt, blocksOf, cornerCuts, cutsFromLine, mapStoreys, type Block, type BlockView, type Split } from './blocks';
import { signedAreaM } from './clip';
import { designReducer, initialDesign, type Design, type DesignAction } from './design';
import { localProjector, type Metres } from './projection';
import { viewCamera } from './viewCamera';

const local = localProjector([145, -37.8]);
const at = (ring: Metres[]): Position[] => ring.map(local.unproject);
const area = (b: Block) => Math.abs(signedAreaM(b.ring.map(local.project)));
const areas = (blocks: Block[]) => blocks.map((b) => Math.round(area(b))).sort((a, b) => a - b);

const L: Metres[] = [[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]];
const U: Metres[] = [[0, 0], [30, 0], [30, 20], [20, 20], [20, 8], [10, 8], [10, 20], [0, 20]];
const whole: Split = { storeys: 3 };
const cutAll = (ring: Metres[], split = whole) => cornerCuts(at(ring), split).reduce(addCut, split);

// Straight down from 200 m, so 1 m is about 5 px and the maths is easy to follow.
const size = { width: 1000, height: 1000 };
const F = 500 / Math.tan((36.87 * Math.PI) / 360);
const down = ([x, y]: Metres) => ({ x: 500 + (F * x) / 200, y: 500 - (F * y) / 200 });
const G: Metres[] = [[-20, -20], [20, -20], [20, 20], [-20, 20]];
const view: BlockView = { cam: viewCamera(G, G.map(down), size, 36.87)!, ...local, floorHeightM: 3, flat: false };
const px = (m: Metres, h = 9) => view.cam.project([...m, h]);

describe('splitting at the corners', () => {
  it('makes three blocks of an L and five of a U, losing no area', () => {
    expect(areas(blocksOf(at(L), cutAll(L)))).toEqual([100, 200, 200]);
    const u = blocksOf(at(U), cutAll(U));
    expect(u).toHaveLength(5);
    expect(u.reduce((n, b) => n + area(b), 0)).toBeCloseTo(480, 0);
  });

  it('works whichever way round the outline was drawn, and finds nothing on a box', () => {
    expect(areas(blocksOf(at([...L].reverse()), cutAll([...L].reverse())))).toEqual([100, 200, 200]);
    expect(cornerCuts(at([[0, 0], [20, 0], [20, 10], [0, 10]]), whole)).toEqual([]);
  });
});

describe('drawing a cut', () => {
  const blocks = blocksOf(at(L), whole);

  it('squares up a rough line and lands it on the inner corner', () => {
    const [cut, ...rest] = cutsFromLine(blocks, px([11, -1]), px([9.4, 11]), view);
    expect(rest).toEqual([]);
    expect(areas(blocksOf(at(L), addCut(whole, cut)))).toEqual([200, 300]);
  });

  it('cuts where it is drawn when no corner is near', () => {
    const [cut] = cutsFromLine(blocks, px([20, -1]), px([20.5, 11]), view);
    expect(areas(blocksOf(at(L), addCut(whole, cut)))[0]).toBeCloseTo(97, -1);
  });

  it('cuts both arms of a U with one line', () => {
    const u = blocksOf(at(U), cutAll(U));
    expect(cutsFromLine(u, px([-1, 14]), px([31, 14]), view)).toHaveLength(2);
  });

  it('ignores a line off the building or only part way in', () => {
    expect(cutsFromLine(blocks, px([40, 0]), px([40, 20]), view)).toEqual([]);
    expect(cutsFromLine(blocks, px([20, -2]), px([20, 3]), view)).toEqual([]);
  });
});

describe('blocks and pulls', () => {
  const split = mapStoreys(cutAll(L), () => 6, blocksOf(at(L), cutAll(L)).find((b) => area(b) > 150)!.path);

  it('keeps heights when a wall moves, and the blocks follow it', () => {
    const longer = L.map(([x, y]): Metres => [x === 30 ? 40 : x, y]);
    const before = blocksOf(at(L), split);
    const after = blocksOf(at(longer), split);
    expect(after.map((b) => [b.path, b.storeys])).toEqual(before.map((b) => [b.path, b.storeys]));
    expect(areas(after)).toEqual([100, 200, 300]);
  });

  it('drops a block when its wall is pulled past the cut, and restores it when pulled back', () => {
    const bar: Metres[] = [[0, 0], [30, 0], [30, 10], [0, 10]];
    const cut: Split = { cut: [local.unproject([20, 0]), local.unproject([20, 10])], left: { storeys: 2 }, right: { storeys: 7 } };
    expect(blocksOf(at(bar), cut).map((b) => b.storeys)).toEqual([2, 7]);
    const short = bar.map(([x, y]): Metres => [Math.min(x, 15), y]);
    expect(blocksOf(at(short), cut).map((b) => b.storeys)).toEqual([2]);
    expect(blocksOf(at(bar), cut)).toHaveLength(2);
  });
});

describe('picking a block', () => {
  it('finds the block under the pointer and nothing off the building', () => {
    const blocks = blocksOf(at(L), cutAll(L));
    const hit = blocks.find((b) => b.path === blockAt(blocks, px([20, 5]), view))!;
    expect(area(hit)).toBeCloseTo(200, 0);
    expect(blockAt(blocks, px([20, 20]), view)).toBeNull();
  });
});

describe('blocks in the design', () => {
  const run = (actions: DesignAction[], from: Design = initialDesign) => actions.reduce(designReducer, from);
  const built = run([
    { type: 'parcelSelected' },
    { type: 'chooseType', id: 'multi-storey-apartment' },
    { type: 'strokeStart', point: local.unproject(L[0]) },
    { type: 'strokeEnd', outline: { ring: at(L), curved: false } },
    { type: 'setStoreys', value: 3 },
  ]);
  const closed = (d: Design) => {
    if (d.sketch.kind !== 'closed') throw new Error(d.sketch.kind);
    return d.sketch;
  };
  const heights = (d: Design) => blocksOf(closed(d).ring, closed(d).split ?? { storeys: closed(d).suggestions.storeys }).map((b) => b.storeys);
  const split = run([{ type: 'startSplit' }, { type: 'addCuts', cuts: cornerCuts(closed(built).ring, whole) }, { type: 'endSplit' }], built);

  it('gives each block its own height, with the tallest kept as the building height', () => {
    const [first, second] = blocksOf(closed(split).ring, closed(split).split!);
    const d = run([{ type: 'selectBlock', path: first.path }, { type: 'setStoreys', value: 6 }, { type: 'selectBlock', path: second.path }, { type: 'stepStoreys', by: -1 }], split);
    expect(heights(d)).toEqual([6, 2, 3]);
    expect(closed(d).suggestions.storeys).toBe(6);
    expect(heights(run([{ type: 'undo' }], d))).toEqual([6, 3, 3]);
    expect(heights(run([{ type: 'undo' }, { type: 'undo' }], d))).toEqual([3, 3, 3]);
    expect(heights(run([{ type: 'selectBlock', path: null }, { type: 'stepStoreys', by: 1 }], d))).toEqual([7, 3, 4]);
    expect(heights(run([{ type: 'joinBlocks' }], d))).toEqual([6]);
  });

  it('undoes a cut with the split tool still on', () => {
    const cutting = run([{ type: 'startSplit' }, { type: 'addCuts', cuts: cornerCuts(closed(built).ring, whole) }, { type: 'undo' }], built);
    expect(closed(cutting).splitting).toBe(true);
    expect(heights(cutting)).toEqual([3]);
  });
});
