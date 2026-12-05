import { describe, expect, it } from 'vitest';
import type { Position } from '../geo';
import { hiddenOfRing } from './facing';
import { localProjector } from './projection';
import { ORIGIN, ringAt } from './testGeo';

const { unproject } = localProjector(ORIGIN);
const camera = (x: number, y: number): Position => unproject([x, y]);
const rect = ringAt([[0, 0], [20, 0], [20, 10], [0, 10]]);
const idx = (flags: boolean[]) => flags.flatMap((f, i) => (f ? [i] : []));

describe('hiddenOfRing', () => {
  it('a camera square on to one side hides the two far corners and the far and side walls', () => {
    const south = hiddenOfRing(rect, camera(10, -200));
    expect(idx(south.vertices)).toEqual([2, 3]);
    expect(idx(south.edges)).toEqual([1, 2, 3]);
    expect(idx(hiddenOfRing(rect, camera(10, 210)).vertices)).toEqual([0, 1]);
    expect(idx(hiddenOfRing(rect, camera(-200, 5)).vertices)).toEqual([1, 2]);
    expect(idx(hiddenOfRing(rect, camera(220, 5)).vertices)).toEqual([0, 3]);
  });

  it('a camera off a corner hides the two far walls and only the corner between them', () => {
    const cases: [Position, number[], number[]][] = [
      [camera(-150, -150), [2], [1, 2]],
      [camera(170, -150), [3], [2, 3]],
      [camera(170, 160), [0], [0, 3]],
      [camera(-150, 160), [1], [0, 1]],
    ];
    for (const [cam, vertices, edges] of cases) {
      const h = hiddenOfRing(rect, cam);
      expect(idx(h.vertices)).toEqual(vertices);
      expect(idx(h.edges)).toEqual(edges);
    }
  });

  it('gives the same answer for the reversed winding', () => {
    const reversed = [...rect].reverse();
    const h = hiddenOfRing(reversed, camera(-150, -150));
    const hiddenPoints = idx(h.vertices).map((i) => reversed[i]);
    expect(hiddenPoints).toEqual([rect[2]]);
  });

  it('hides nothing for a ring that is not an area', () => {
    expect(hiddenOfRing([rect[0], rect[1]], camera(0, -100))).toEqual({ edges: [false, false], vertices: [false, false] });
  });

  it('always leaves at least one wall facing the camera', () => {
    for (const [x, y] of [[10, -200], [-150, -150], [300, 5], [10, 400]]) {
      expect(hiddenOfRing(rect, camera(x, y)).edges.filter((h) => !h).length).toBeGreaterThanOrEqual(1);
    }
  });
});
