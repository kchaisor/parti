import { describe, expect, it, vi } from 'vitest';
import { addSketchLayers, SKETCH_SOURCE } from './sketch';

function fakeMap() {
  const sources = new Map<string, unknown>();
  const layers: string[] = [];
  return {
    sources,
    layers,
    getSource: (id: string) => sources.get(id),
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

describe('addSketchLayers', () => {
  it('can run twice on the same map (React StrictMode remounts the effect)', () => {
    const map = fakeMap();
    addSketchLayers(map as never);
    expect(() => addSketchLayers(map as never)).not.toThrow();
    expect(map.addSource).toHaveBeenCalledTimes(1);
    expect(map.addLayer).toHaveBeenCalledTimes(4);
    expect(map.getSource(SKETCH_SOURCE)).toBeTruthy();
  });
});
