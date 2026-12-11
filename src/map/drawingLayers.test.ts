import { describe, expect, it, vi } from 'vitest';
import { addDrawingLayers } from './drawingLayers';
import { MASS_LAYER } from './mass';
import { EDGE_HIGHLIGHT_CASING_LAYER, EDGE_HIGHLIGHT_LAYER } from './pullEdge';
import { EDGE_LABEL_LAYER, SELECTED_EDGE_LABEL_LAYER } from './sketch';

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
    for (const id of map.layers.filter((l) => l.startsWith('sketch-') && l !== SELECTED_EDGE_LABEL_LAYER)) expect(map.layers.indexOf(id)).toBeLessThan(mass);
    expect(map.layers[map.layers.indexOf(MASS_LAYER) + 1]).toBe(EDGE_HIGHLIGHT_CASING_LAYER);
  });

  it('draws the edge highlight above the mass, casing first, then the selected edge label as the top layer', () => {
    const map = fakeMap();
    addDrawingLayers(map as never);
    expect(map.layers.slice(-3)).toEqual([EDGE_HIGHLIGHT_CASING_LAYER, EDGE_HIGHLIGHT_LAYER, SELECTED_EDGE_LABEL_LAYER]);
    expect(map.layers.indexOf(EDGE_HIGHLIGHT_LAYER)).toBeGreaterThan(map.layers.indexOf(MASS_LAYER));
    expect(map.layers.filter((l) => l.startsWith('edge-highlight'))).toHaveLength(2);
    expect((map.addLayer.mock.calls.find(([l]) => l.id === EDGE_HIGHLIGHT_LAYER) as unknown[]).length).toBe(1);
  });

  it('puts the selected edge label in its own symbol layer above the mass, and the other labels stay beneath it', () => {
    const map = fakeMap();
    addDrawingLayers(map as never);
    expect(map.layers.indexOf(SELECTED_EDGE_LABEL_LAYER)).toBeGreaterThan(map.layers.indexOf(MASS_LAYER));
    expect(map.layers.indexOf(EDGE_LABEL_LAYER)).toBeLessThan(map.layers.indexOf(MASS_LAYER));
    const added = map.addLayer.mock.calls.map(([l]) => l as { id: string; type: string; filter?: unknown; layout?: Record<string, unknown>; paint?: Record<string, unknown> });
    const selected = added.find((l) => l.id === SELECTED_EDGE_LABEL_LAYER)!;
    const normal = added.find((l) => l.id === EDGE_LABEL_LAYER)!;
    expect(selected.type).toBe('symbol');
    expect(JSON.stringify(selected.filter)).toContain('"=="');
    expect(JSON.stringify(normal.filter)).toContain('"!="');
    expect(selected.layout).toEqual(normal.layout);
    expect(selected.paint).toEqual({ ...normal.paint, 'text-halo-width': 1.5 });
    expect(selected.layout).toMatchObject({ 'text-size': 12 });
    expect(selected.paint).toMatchObject({ 'text-color': '#1B2430', 'text-halo-color': '#FFFFFF' });
  });

  it('is idempotent (React StrictMode remounts the effect)', () => {
    const map = fakeMap();
    addDrawingLayers(map as never);
    const before = [...map.layers];
    expect(() => addDrawingLayers(map as never)).not.toThrow();
    expect(map.layers).toEqual(before);
  });
});
