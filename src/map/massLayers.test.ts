import { describe, expect, it, vi } from 'vitest';
import { addMassLayers, massCollection, MASS_LAYER, MASS_SOURCE } from './mass';
import { defaultSuggestions } from '../lib/sketch/mass';
import { sketchCollection, SKETCH_SOURCE } from './sketch';

function fakeMap() {
  const sources = new Map<string, unknown>();
  const layers: string[] = [];
  return {
    getSource: (id: string) => sources.get(id),
    getLayer: (id: string) => (layers.includes(id) ? {} : undefined),
    addSource: vi.fn((id: string, spec: unknown) => {
      if (sources.has(id)) throw new Error(`There is already a source with ID "${id}"`);
      sources.set(id, spec);
    }),
    addLayer: vi.fn((layer: { id: string }) => {
      if (layers.includes(layer.id)) throw new Error(`Layer "${layer.id}" already exists`);
      layers.push(layer.id);
    }),
  };
}

describe('addMassLayers', () => {
  it('can run twice on the same map (React StrictMode remounts the effect)', () => {
    const map = fakeMap();
    addMassLayers(map as never);
    expect(() => addMassLayers(map as never)).not.toThrow();
    expect(map.addSource).toHaveBeenCalledTimes(1);
    expect(map.addLayer).toHaveBeenCalledTimes(1);
  });

  it('recovers when the source exists but the layer does not', () => {
    const map = fakeMap();
    map.addSource(MASS_SOURCE, {});
    expect(() => addMassLayers(map as never)).not.toThrow();
    expect(map.addLayer).toHaveBeenCalledTimes(1);
  });

  it('uses its own ids, extrudes from base 0 by the height property', () => {
    const map = fakeMap();
    addMassLayers(map as never);
    const layer = map.addLayer.mock.calls[0][0] as { id: string; type: string; source: string; paint: Record<string, unknown> };
    expect(MASS_SOURCE).not.toBe(SKETCH_SOURCE);
    expect(MASS_LAYER).not.toMatch(/^sketch/);
    expect(layer).toMatchObject({ id: MASS_LAYER, type: 'fill-extrusion', source: MASS_SOURCE });
    expect(layer.paint['fill-extrusion-base']).toBe(0);
    expect(layer.paint['fill-extrusion-height']).toEqual(['get', 'height']);
  });
});

describe('massCollection', () => {
  const ring: [number, number][] = [[0, 0], [1, 0], [1, 1]];

  it('is empty without rings', () => {
    expect(massCollection(null, 12).features).toEqual([]);
  });

  it('closes each ring and carries the total height', () => {
    const c = massCollection([ring, ring], 12);
    expect(c.features).toHaveLength(2);
    expect(c.features[0].properties.height).toBe(12);
    expect(c.features[0].geometry.coordinates[0]).toHaveLength(4);
    expect(c.features[0].geometry.coordinates[0][3]).toEqual(ring[0]);
  });
});

describe('sketchCollection once confirmed', () => {
  const closed = (confirmed: boolean) => ({
    kind: 'closed' as const, buildingType: 'x', mode: 'polyline' as const,
    ring: [[0, 0], [1, 0], [1, 1]] as [number, number][], suggestions: defaultSuggestions(), confirmed,
  });
  const roles = (confirmed: boolean) => sketchCollection(closed(confirmed), null).features.filter((f) => f.properties.role !== 'edgelabel').map((f) => f.properties.role);

  it('hides the flat fill under the mass but keeps the outline', () => {
    expect(roles(false)).toEqual(['fill', 'line']);
    expect(roles(true)).toEqual(['line']);
  });
});
