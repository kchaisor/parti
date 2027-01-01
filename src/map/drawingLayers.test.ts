import { describe, expect, it, vi } from 'vitest';
import { TREES_LAYER } from './grounds';
import { ROOF_LAYER } from './roofLayer';
import { addDrawingLayers } from './drawingLayers';
import { MASS_LAYER } from './mass';
import { EDGE_HIGHLIGHT_CASING_LAYER, EDGE_HIGHLIGHT_LAYER } from './pullEdge';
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
    addLayer: vi.fn((l: { id: string }, before?: string) => {
      if (layers.includes(l.id)) throw new Error('dup layer');
      layers.splice(before ? layers.indexOf(before) : layers.length, 0, l.id);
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
    expect(map.layers[map.layers.indexOf(MASS_LAYER) + 1]).toBe(ROOF_LAYER);
    expect(map.layers[map.layers.indexOf(ROOF_LAYER) + 1]).toBe(TREES_LAYER);
    expect(map.layers[map.layers.indexOf(TREES_LAYER) + 1]).toBe(EDGE_HIGHLIGHT_CASING_LAYER);
  });

  it('draws the edge highlight above the mass, casing first, as the last two layers', () => {
    const map = fakeMap();
    addDrawingLayers(map as never);
    expect(map.layers.slice(-2)).toEqual([EDGE_HIGHLIGHT_CASING_LAYER, EDGE_HIGHLIGHT_LAYER]);
    expect(map.layers.indexOf(EDGE_HIGHLIGHT_LAYER)).toBeGreaterThan(map.layers.indexOf(MASS_LAYER));
    expect(map.layers.filter((l) => l.startsWith('edge-highlight'))).toHaveLength(2);
    expect((map.addLayer.mock.calls.find(([l]) => l.id === EDGE_HIGHLIGHT_LAYER) as unknown[]).length).toBe(1);
  });

  it('is idempotent (React StrictMode remounts the effect)', () => {
    const map = fakeMap();
    addDrawingLayers(map as never);
    const before = [...map.layers];
    expect(() => addDrawingLayers(map as never)).not.toThrow();
    expect(map.layers).toEqual(before);
  });
});
