import { describe, expect, it } from 'vitest';
import { MASS_STOREY_GAP_M, MASS_STOREY_GAP_MAX_FRACTION, storeyBlocks, DEFAULT_FLOOR_HEIGHT_M, DEFAULT_STOREYS, defaultSuggestions, gfaM2, parseNumber, totalHeightM, validFloorHeight, validStoreys } from './mass';

describe('mass numbers', () => {
  it('total height is storeys times floor-to-floor', () => {
    expect(totalHeightM(4, 3)).toBe(12);
    expect(totalHeightM(1, 2.7)).toBeCloseTo(2.7, 9);
  });

  it('GFA is footprint area times storeys', () => {
    expect(gfaM2(200, 4)).toBe(800);
    expect(gfaM2(0, 4)).toBe(0);
  });

  it('storeys must be an integer of at least 1', () => {
    for (const n of [1, 2, 40]) expect(validStoreys(n)).toBe(true);
    for (const n of [0, -1, 1.5, NaN, Infinity]) expect(validStoreys(n)).toBe(false);
  });

  it('floor height must be a finite number above 0', () => {
    for (const n of [0.1, 3, 4.25]) expect(validFloorHeight(n)).toBe(true);
    for (const n of [0, -3, NaN, Infinity]) expect(validFloorHeight(n)).toBe(false);
  });

  it('empty or blank text parses to NaN rather than 0', () => {
    expect(parseNumber('')).toBeNaN();
    expect(parseNumber('  ')).toBeNaN();
    expect(parseNumber('3.5')).toBe(3.5);
  });

  it('defaults are plain guesses, unedited, trim off', () => {
    expect(defaultSuggestions()).toEqual({ storeys: DEFAULT_STOREYS, floorHeightM: DEFAULT_FLOOR_HEIGHT_M, trim: false, edited: { storeys: false, floorHeightM: false } });
    expect([DEFAULT_STOREYS, DEFAULT_FLOOR_HEIGHT_M]).toEqual([4, 3]);
  });
});

describe('storeyBlocks', () => {
  it('the default gap is zero, so blocks abut', () => {
    expect(MASS_STOREY_GAP_M).toBe(0);
    expect(storeyBlocks(2, 3).map((x) => x.height)).toEqual([3, 6]);
  });

  it('stacks one block per storey with a gap under each top', () => {
    const b = storeyBlocks(4, 3, 0.15);
    expect(b).toHaveLength(4);
    expect(b.map((x) => x.base)).toEqual([0, 3, 6, 9]);
    b.forEach((x, i) => expect(x.height).toBeCloseTo((i + 1) * 3 - 0.15, 9));
  });

  it('each block starts above the previous block top by exactly the gap', () => {
    const b = storeyBlocks(5, 2.7, 0.15);
    for (let i = 1; i < b.length; i++) expect(b[i].base - b[i - 1].height).toBeCloseTo(0.15, 9);
  });

  it('has no gap between storeys by default: every block starts exactly at the previous height', () => {
    expect(MASS_STOREY_GAP_M).toBe(0);
    const b = storeyBlocks(5, 3.3);
    for (let i = 1; i < b.length; i++) expect(b[i].base).toBe(b[i - 1].height);
    expect(b[b.length - 1].height).toBeCloseTo(totalHeightM(5, 3.3), 9);
  });

  it('alternates tone starting at 0', () => {
    expect(storeyBlocks(5, 3).map((x) => x.tone)).toEqual([0, 1, 0, 1, 0]);
  });

  it('the roof plus the gap is the total height, which is unchanged', () => {
    for (const [n, f] of [[1, 3], [4, 3], [12, 3.3], [3, 0.1]] as const) {
      const b = storeyBlocks(n, f);
      const gap = Math.min(MASS_STOREY_GAP_M, MASS_STOREY_GAP_MAX_FRACTION * f);
      expect(b[b.length - 1].height + gap).toBeCloseTo(totalHeightM(n, f), 9);
    }
  });

  it('one storey is a single block from 0', () => {
    expect(storeyBlocks(1, 3)).toEqual([{ base: 0, height: 3 - MASS_STOREY_GAP_M, tone: 0 }]);
  });

  it('clamps the gap to a fraction of a small floor height so no block is flat or negative', () => {
    const b = storeyBlocks(3, 0.1, 0.15);
    for (const x of b) expect(x.height - x.base).toBeCloseTo(0.1 * (1 - MASS_STOREY_GAP_MAX_FRACTION), 9);
    for (const f of [0.1, 0.2, 0.5, 1, 3]) for (const x of storeyBlocks(6, f)) expect(x.height - x.base).toBeGreaterThan(0);
  });

  it('a zero or negative gap leaves blocks flush', () => {
    expect(storeyBlocks(2, 3, 0)[0].height).toBe(3);
    expect(storeyBlocks(2, 3, -1)[0].height).toBe(3);
  });

  it('floor heights in 0.1 steps give positive heights', () => {
    for (let f = 0.1; f < 6; f += 0.1) for (const x of storeyBlocks(4, f)) expect(x.height - x.base).toBeGreaterThan(0);
  });

  it('rejects non-integer, zero storeys and invalid floor heights', () => {
    expect(storeyBlocks(1.5, 3)).toEqual([]);
    expect(storeyBlocks(0, 3)).toEqual([]);
    expect(storeyBlocks(3, 0)).toEqual([]);
    expect(storeyBlocks(3, NaN)).toEqual([]);
  });
});
