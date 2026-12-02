import { describe, expect, it } from 'vitest';
import type { PolygonGeometry } from '../geo';
import { isStackedOn } from './stacked';
import { parcelRect } from './testGeo';

const multi = (...polys: PolygonGeometry[]): PolygonGeometry => ({
  type: 'MultiPolygon',
  coordinates: polys.map((p) => p.coordinates as number[][][]),
});

describe('isStackedOn', () => {
  const lot = parcelRect(0, 0, 15, 40);

  it('treats an identical parcel as stacked', () => {
    expect(isStackedOn(lot, parcelRect(0, 0, 15, 40))).toBe(true);
  });

  it('treats a parcel inside, or containing, this one as stacked', () => {
    expect(isStackedOn(lot, parcelRect(2, 2, 10, 30))).toBe(true);
    expect(isStackedOn(lot, parcelRect(-5, -5, 30, 60))).toBe(true);
  });

  it('does not treat touching neighbours as stacked', () => {
    expect(isStackedOn(lot, parcelRect(-15, 0, 0, 40))).toBe(false);
    expect(isStackedOn(lot, parcelRect(15, 0, 30, 40))).toBe(false);
    expect(isStackedOn(lot, parcelRect(0, 40, 15, 80))).toBe(false);
  });

  it('does not treat a distant parcel as stacked', () => {
    expect(isStackedOn(lot, parcelRect(100, 100, 120, 130))).toBe(false);
  });

  it('works for a multipolygon neighbour', () => {
    expect(isStackedOn(lot, multi(parcelRect(0, 0, 15, 40)))).toBe(true);
    expect(isStackedOn(lot, multi(parcelRect(-15, 0, 0, 40)))).toBe(false);
  });
});
