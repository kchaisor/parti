import { describe, expect, it, vi } from 'vitest';
import { addDrawingLayers } from './drawingLayers';
import { MASS_LAYER } from './mass';
import { EDGE_LABEL_LAYER } from './sketch';

function fakeMap() {
  const sources = new Set<string>();
  const layers: string[] = [];
  return {
    layers,
    getSource: (id: string) => (sources.has(id) ? {} : undefined),
    getLayer: (id: string) => (layers.includes(id) ? {} : undefined),
    getStyle: () => ({ layers: [{ id: 'r', type: 'symbol', layout: { 'text-font': ['Noto Sans Regular'] } }] }),
    addSource: vi.fn((id: string) => {
      if (sources.has(id)) throw new Error('dup source');
      sources.add(id);
    }),
    addLayer: vi.fn((l: { id: string }) => {
      if (layers.includes(l.id)) throw new Error('dup layer');
      layers.push(l.id);
    }),
  };
}

describe('addDrawingLayers', () => {
  it('puts the outline, casing, edge labels and every other sketch layer beneath the mass extrusion', () => {
    const map = fakeMap();
    addDrawingLayers(map as never);
    const mass = map.layers.indexOf(MASS_LAYER);
    expect(mass).toBeGreaterThanOrEqual(0);
    for (const id of ['sketch-line', 'sketch-line-casing', EDGE_LABEL_LAYER]) {
      expect(map.layers).toContain(id);
      expect(map.layers.indexOf(id)).toBeLessThan(mass);
    }
    for (const id of map.layers.filter((l) => l.startsWith('sketch-'))) expect(map.layers.indexOf(id)).toBeLessThan(mass);
    expect(map.layers[map.layers.length - 1]).toBe(MASS_LAYER);
  });

  it('is idempotent (React StrictMode remounts the effect)', () => {
    const map = fakeMap();
    addDrawingLayers(map as never);
    const before = [...map.layers];
    expect(() => addDrawingLayers(map as never)).not.toThrow();
    expect(map.layers).toEqual(before);
  });
});
