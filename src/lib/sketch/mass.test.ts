import { describe, expect, it } from 'vitest';
import { DEFAULT_FLOOR_HEIGHT_M, DEFAULT_STOREYS, defaultSuggestions, gfaM2, parseNumber, totalHeightM, validFloorHeight, validStoreys } from './mass';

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
