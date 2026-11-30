import { describe, expect, it } from 'vitest';
import { withoutExtrusions } from './basemap';

describe('withoutExtrusions', () => {
  it('drops fill-extrusion layers and keeps the rest in order', () => {
    const layers = [
      { id: 'water', type: 'fill' },
      { id: 'building-3d', type: 'fill-extrusion' },
      { id: 'road', type: 'line' },
      { id: 'label', type: 'symbol' },
    ];
    expect(withoutExtrusions(layers).map((l) => l.id)).toEqual(['water', 'road', 'label']);
  });

  it('returns every layer when there are no extrusions', () => {
    const layers = [{ id: 'a', type: 'fill' }];
    expect(withoutExtrusions(layers)).toEqual(layers);
  });
});
