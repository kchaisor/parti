import { describe, expect, it } from 'vitest';
import { withoutExtrusions, withoutPoi } from './basemap';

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

describe('withoutPoi', () => {
  it('drops layers drawn from the poi source layer and keeps street and place labels', () => {
    const layers = [
      { id: 'poi_r20', type: 'symbol', 'source-layer': 'poi' },
      { id: 'poi_transit', type: 'symbol', 'source-layer': 'poi' },
      { id: 'highway-name-minor', type: 'symbol', 'source-layer': 'transportation_name' },
      { id: 'label_other', type: 'symbol', 'source-layer': 'place' },
      { id: 'background', type: 'background' },
    ];
    expect(withoutPoi(layers).map((l) => l.id)).toEqual(['highway-name-minor', 'label_other', 'background']);
  });
});
