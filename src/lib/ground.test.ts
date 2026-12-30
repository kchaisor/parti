import { describe, expect, it } from 'vitest';
import type { Position } from './geo';
import { footingOf, groundFrom } from './ground';
import { dropUnder } from './sketch/levels';
import { localProjector } from './sketch/projection';
import { ringAt } from './sketch/testGeo';
import { checkStandards, type StandardsInput } from './sketch/standardChecks';
import type { Contour } from './site';

const CENTRE: Position = [145, -37.8];
const { unproject } = localProjector(CENTRE);
/** Contours of a height that changes only eastwards. */
const eastwards = (heights: [xM: number, altitudeM: number][]): Contour[] => heights.map(([x, altitudeM]) => ({ altitudeM, line: [unproject([x, -200]), unproject([x + 0.01, 200])] }));
const slope = eastwards(Array.from({ length: 17 }, (_, i): [number, number] => [(i - 8) * 20, 42 + i]));
const ground = groundFrom({ contours: slope, spots: [], centre: CENTRE, reachM: 160 })!;
const boxAt = (x0: number, y0: number, x1: number, y1: number): Position[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map((p) => unproject(p as [number, number]));

describe('the ground between contours', () => {
  it('meets each contour and slopes evenly from one to the next', () => {
    expect(ground.intervalM).toBe(1);
    expect(ground.datumM).toBeCloseTo(50, 2);
    for (const x of [-60, -33, 5, 10, 47]) expect(ground.at(unproject([x, 12]))).toBeCloseTo(50 + x / 20, 1);
  });

  it('rises to a hilltop that only a spot height records', () => {
    const ring = Array.from({ length: 33 }, (_, i): Position => unproject([60 * Math.cos((i * Math.PI) / 16), 60 * Math.sin((i * Math.PI) / 16)]));
    const foot = ring.map((_, i): Position => unproject([90 * Math.cos((i * Math.PI) / 16), 90 * Math.sin((i * Math.PI) / 16)]));
    const contours = [{ altitudeM: 10, line: ring }, { altitudeM: 9, line: foot }];
    const at = (spots: { at: Position; altitudeM: number }[]) => groundFrom({ contours, spots, centre: CENTRE, reachM: 120 })!.at(CENTRE);
    expect(at([])).toBeCloseTo(10, 1);
    expect(at([{ at: CENTRE, altitudeM: 10.8 }])).toBeCloseTo(10.8, 2);
  });

  it('is not made up where there are too few contours', () => {
    expect(groundFrom({ contours: [], spots: [], centre: CENTRE, reachM: 160 })).toBeNull();
    expect(groundFrom({ contours: slope.slice(0, 1), spots: [], centre: CENTRE, reachM: 160 })).toBeNull();
  });
});

describe('a building on the ground', () => {
  it('puts the ground floor halfway between the lowest and highest ground at its walls', () => {
    const { floorM, lowM, highM } = footingOf(ground, boxAt(0, 0, 40, 15));
    expect(lowM).toBeCloseTo(50, 1);
    expect(highM).toBeCloseTo(52, 1);
    expect(floorM).toBeCloseTo(51, 1);
  });

  it('finds how far the ground falls below that floor under each block, and nothing on flat ground', () => {
    const outline = boxAt(0, 0, 40, 15);
    const drop = (ring: Position[], block: Position[]) => dropUnder(ground)({ ring }, { ring: block });
    expect(drop(outline, boxAt(0, 0, 20, 15))).toBeCloseTo(1, 1);
    expect(drop(outline, boxAt(20, 0, 40, 15))).toBeCloseTo(0, 1);
    expect(dropUnder(null)({ ring: outline }, { ring: outline })).toBe(0);
  });

  it('counts that fall in the height limit', () => {
    const lot = ringAt([[0, 0], [30, 0], [30, 40], [0, 40]]);
    const ring = ringAt([[8, 10], [22, 10], [22, 25], [8, 25]]);
    const height = (dropM?: number) => {
      const input: StandardsInput = { kind: 'house', zones: ['NRZ1'], parcel: { type: 'Polygon', coordinates: [[...lot, lot[0]]] }, edges: [], blocks: [{ ring, storeys: 2, heights: 4.4, dropM }], outline: ring, footprintM2: 210, within: true };
      const result = checkStandards(input);
      if (result.state === 'no-zone') throw new Error('no zone');
      return result.checks.find((c) => c.id === 'height')!;
    };
    expect(height()).toMatchObject({ status: 'meets', detail: expect.stringMatching(/^8\.8 m, 2 storeys/) });
    const sloping = height(1.5);
    expect(sloping.status).not.toBe('meets');
    expect(sloping.detail).toMatch(/^10\.3 m above the lowest ground, 2 storeys/);
  });
});
