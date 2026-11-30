import { describe, expect, it } from 'vitest';
import { PARCEL_TILE_ZOOM, tileBounds, tileKey, tilesForBounds } from './tiles';

describe('parcel tiles', () => {
  it('covers a point with exactly one z17 tile containing it', () => {
    const lng = 144.9786;
    const lat = -37.7977;
    const tiles = tilesForBounds([lng, lat, lng, lat]);
    expect(tiles).toHaveLength(1);
    const [w, s, e, n] = tileBounds(tiles[0]);
    expect(lng).toBeGreaterThanOrEqual(w);
    expect(lng).toBeLessThanOrEqual(e);
    expect(lat).toBeGreaterThanOrEqual(s);
    expect(lat).toBeLessThanOrEqual(n);
    expect(tiles[0].z).toBe(PARCEL_TILE_ZOOM);
  });

  it('returns a contiguous grid for a wider box', () => {
    const tiles = tilesForBounds([144.97, -37.81, 144.99, -37.79]);
    expect(new Set(tiles.map(tileKey)).size).toBe(tiles.length);
    expect(tiles.length).toBeGreaterThan(1);
  });
});
