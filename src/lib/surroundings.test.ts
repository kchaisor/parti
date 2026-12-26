import { describe, expect, it } from 'vitest';
import { parcelRect } from './sketch/testGeo';
import { lotAreaM2, sharedM2 } from './sketch/shadow';
import { aroundLot, buildingKey, separateBuildings, type MappedBuilding } from './surroundings';

/** A 20 by 40 m lot. */
const LOT = parcelRect(0, 0, 20, 40);
const place = aroundLot(LOT);
const house = (x0: number, y0: number, x1: number, y1: number, properties: Record<string, unknown> = { render_height: 8, render_min_height: 0 }): MappedBuilding => ({ geometry: parcelRect(x0, y0, x1, y1), properties });

describe('aroundLot', () => {
  it('measures from the edge of the lot, along a side or off a corner', () => {
    expect(place(house(50, 10, 60, 20))?.properties.away).toBeCloseTo(30, 1);
    expect(place(house(23, 44, 30, 50))?.properties.away).toBeCloseTo(5, 1);
  });

  it('measures to the nearest wall, not the nearest corner, of a long building', () => {
    expect(place(house(35, -200, 45, 300))?.properties.away).toBeCloseTo(15, 1);
  });

  it('keeps a neighbour built up to the boundary, at no distance', () => {
    expect(place(house(20, 0, 30, 20))?.properties.away).toBeCloseTo(0, 3);
    // Outlines are rarely exact, so one can lie a little over the line.
    expect(place(house(19, 0, 30, 20))?.properties.away).toBe(0);
  });

  it('leaves out what stands on the lot, even when its outline strays over the boundary', () => {
    expect(place(house(5, 5, 15, 15))).toBeNull();
    expect(place(house(-1, 5, 15, 15))).toBeNull();
  });

  it('cuts only the lot out of a row that runs across it', () => {
    const row = place(house(-100, 10, 100, 30))!;
    expect(row.properties.away).toBe(0);
    expect(lotAreaM2(row.geometry)).toBeCloseTo(180 * 20, -1);
    expect(sharedM2(row.geometry, LOT)).toBeLessThan(0.1);
  });

  it('leaves out what is past the largest radius', () => {
    expect(place(house(515, 0, 530, 10))).not.toBeNull();
    expect(place(house(525, 0, 540, 10))).toBeNull();
  });

  it('says when a height is only a stand-in', () => {
    const p = (properties: Record<string, unknown>) => place(house(50, 0, 60, 10, properties))?.properties;
    expect(p({ render_height: 12, render_min_height: 3 })).toMatchObject({ height: 12, base: 3, known: true });
    expect(p({ render_height: 5 })).toMatchObject({ height: 5, base: 0, known: false });
    expect(p({})).toMatchObject({ height: 5, known: false });
  });

  it('takes apart buildings the tiles gathered into one shape', () => {
    const parts = [parcelRect(100, 0, 110, 10), parcelRect(26, 0, 40, 10)].map((g) => g.coordinates as number[][][]);
    const apart = separateBuildings({ geometry: { type: 'MultiPolygon', coordinates: parts }, properties: { render_height: 9 } }).map(place);
    expect(apart.map((b) => Math.round(b!.properties.away))).toEqual([80, 6]);
    expect(apart.every((b) => b!.properties.height === 9)).toBe(true);
  });
});

describe('buildingKey', () => {
  it('is the same for the same building, and not for one stacked on it', () => {
    expect(buildingKey(house(0, 0, 5, 5))).toBe(buildingKey(house(0, 0, 5, 5)));
    expect(buildingKey(house(0, 0, 5, 5))).not.toBe(buildingKey(house(0, 0, 5, 5, { render_height: 20, render_min_height: 8 })));
  });
});
