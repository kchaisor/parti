import { describe, expect, it, vi } from 'vitest';
import type { ParcelFeature } from './geo';
import { ParcelStore } from './parcelStore';
import { tileBounds, type Tile } from './tiles';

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

  it('returns only loaded parcels near the selected one, never the parcel itself', async () => {
    const box = (pfi: string, x: number): ParcelFeature => ({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [[[x, 0], [x + 1, 0], [x + 1, 1], [x, 1], [x, 0]]] },
      properties: { prop_pfi: pfi },
    });
    const store = new ParcelStore(async () => [box('a', 0), box('b', 1), box('far', 50)]);
    await store.ensure([tile(1)], new AbortController().signal);
    const near = store.neighbours('a', 0.1);
    expect(near).toHaveLength(1);
    expect(near[0]).toBe(store.get('b')!.geometry);
    expect(store.neighbours('missing', 0.1)).toEqual([]);
  });

  it('gives the loaded lots in an area and says when part of it has not loaded', async () => {
    const at: Tile = { z: 17, x: 118316, y: 80402 };
    const [w, s, e, n] = tileBounds(at);
    const [x, y] = [(w + e) / 2, (s + n) / 2];
    const box = (d: number): [number, number, number, number] => [x - d, y - d, x + d, y + d];
    const square: ParcelFeature = { ...parcel('here'), geometry: { type: 'Polygon', coordinates: [[[x, y], [x + 1e-5, y], [x + 1e-5, y + 1e-5], [x, y]]] } };
    const store = new ParcelStore(async () => [square]);
    expect(store.near(box(1e-5))).toEqual({ lots: [], complete: false });
    await store.ensure([at], new AbortController().signal);
    expect(store.near(box(1e-5))).toEqual({ lots: [square], complete: true });
    expect(store.near(box(0.01)).complete).toBe(false);
  });
});
