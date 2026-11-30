import { describe, expect, it, vi } from 'vitest';
import type { ParcelFeature } from './geo';
import { ParcelStore } from './parcelStore';
import type { Tile } from './tiles';

const parcel = (pfi: string): ParcelFeature => ({
  type: 'Feature',
  geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
  properties: { prop_pfi: pfi },
});
const tile = (x: number): Tile => ({ z: 17, x, y: 1 });

describe('ParcelStore', () => {
  it('fetches each tile once and dedupes parcels shared across tiles', async () => {
    const fetchTile = vi.fn(async (t: Tile) => [parcel('shared'), parcel(`only-${t.x}`)]);
    const store = new ParcelStore(fetchTile);
    const signal = new AbortController().signal;
    await store.ensure([tile(1), tile(2)], signal);
    await store.ensure([tile(1), tile(2)], signal);
    expect(fetchTile).toHaveBeenCalledTimes(2);
    expect(store.collection().features.map((f) => f.properties.prop_pfi).sort()).toEqual([
      'only-1',
      'only-2',
      'shared',
    ]);
  });

  it('reports failed tiles and does not cache them as empty', async () => {
    const fetchTile = vi.fn(async (): Promise<ParcelFeature[]> => {
      throw new Error('boom');
    });
    const store = new ParcelStore(fetchTile);
    const result = await store.ensure([tile(1)], new AbortController().signal);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].error.message).toBe('boom');
    expect(store.has(tile(1))).toBe(false);
    expect(store.collection().features).toEqual([]);
  });
});
