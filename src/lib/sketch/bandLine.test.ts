import { describe, expect, it } from 'vitest';
import type { Position } from '../geo';
import { bandRing } from './bandLine';
import { designReducer, initialDesign, type DesignAction } from './design';
import { polygonAreaM2 } from './measure';
import { legSnap } from './orthoSnap';
import { planApartments } from './apartments';
import { blocksOf } from './blocks';
import { localProjector, type Metres } from './projection';
import { lineOutline, type SketchState } from './state';
import { ORIGIN, parcelRect, ringAt } from './testGeo';
import { rotate } from './testShapes';

const { project } = localProjector(ORIGIN);
const cornersOf = (ring: Position[]) => ring.map((p) => project(p).map((v) => Math.round(v * 100) / 100 + 0).join()).sort();
const L: Metres[] = [[7, 40], [7, 7], [50, 7]];
const run = (actions: DesignAction[]) => actions.reduce(designReducer, initialDesign).sketch;
const drawing = (pts: Metres[], width?: number): DesignAction[] => [{ type: 'parcelSelected' }, { type: 'chooseType', id: 'multi-storey-apartment' }, { type: 'setMode', mode: 'line' }, ...(width ? [{ type: 'setLineWidth', value: width } as const] : []), ...ringAt(pts).map((point) => ({ type: 'addVertex', point }) as const)];

describe('a building drawn as a line', () => {
  it('is as wide as asked, with the line down the middle', () => {
    expect(cornersOf(bandRing(ringAt([[0, 0], [30, 0]]), 14)!)).toEqual(['0,-7', '0,7', '30,-7', '30,7']);
    expect(cornersOf(bandRing(ringAt(L), 14)!)).toEqual(['0,0', '0,40', '14,14', '14,40', '50,0', '50,14']);
    expect(polygonAreaM2(bandRing(ringAt(rotate(L, 31)), 14)!)).toBeCloseTo(14 * 40 + 36 * 14, 0);
  });

  it('is not built when it would run into itself', () => {
    expect(bandRing(ringAt([[0, 0]]), 14)).toBeNull();
    expect(bandRing(ringAt([[0, 0], [30, 0], [30, 10], [0, 10]]), 14)).toBeNull();
    expect(bandRing(ringAt([[0, 0], [30, 0], [2, 3]]), 14)).toBeNull();
    expect(bandRing(ringAt([[0, 0], [30, 0], [30, 5]]), 14)).toBeNull();
    expect(bandRing(ringAt([[0, 0], [40, 0], [40, 40], [0, 40], [0, 0]]), 14)).toBeNull();
    expect(bandRing(ringAt([[0, 0], [30, 0], [30, 30], [0, 30]]), 14)).not.toBeNull();
  });

  it('becomes an ordinary building when finished, which takes homes around stairs', () => {
    const s = run([...drawing(L), { type: 'finish' }]);
    if (s.kind !== 'closed') throw new Error(s.kind);
    expect(s.mode).toBe('line');
    expect(s.confirmed).toBe(true);
    expect(cornersOf(s.ring)).toEqual(['0,0', '0,40', '14,14', '14,40', '50,0', '50,14']);
    expect(planApartments(s.ring, blocksOf(s.ring, { storeys: 5 }), 3, { access: 'stairs' }).kind).toBe('ok');
  });

  it('takes a new width half way, undoes a point, and stays open while it can not be built', () => {
    const width = (s: SketchState) => polygonAreaM2(lineOutline(s)!) / 30;
    const bar = drawing([[0, 0], [30, 0]], 10);
    expect(width(run(bar))).toBeCloseTo(10, 1);
    expect(width(run([...bar, { type: 'setLineWidth', value: 16 }]))).toBeCloseTo(16, 1);
    expect(run([...bar, { type: 'setLineWidth', value: 80 }])).toEqual(run(bar));
    expect(run([...bar, { type: 'undoVertex' }, { type: 'finish' }]).kind).toBe('drawing');
    expect(run([...bar, { type: 'undoVertex' }, { type: 'undoVertex' }])).toMatchObject({ kind: 'idle', mode: 'line', lineWidthM: 10 });
    expect(run([...bar, { type: 'cancel' }])).toMatchObject({ kind: 'idle', mode: 'line', lineWidthM: 10 });
  });

  it('snaps a leg square to the one before, then to the lot', () => {
    const lot = parcelRect(-50, -50, 100, 100);
    const [a, b, near] = ringAt([[0, 0], ...rotate([[20, 0], [21, 15]], 25)]);
    const [bx, by] = project(b);
    const [x, y] = project(legSnap([a, b], near, lot).point);
    expect((x - bx) * bx + (y - by) * by).toBeCloseTo(0, 3);
    const first = project(legSnap([a], ringAt([[20, 1]])[0], lot).point);
    expect(first[1]).toBeCloseTo(0, 3);
    expect(legSnap([a, b], near, lot, true).point).toEqual(near);
  });
});
