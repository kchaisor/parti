import { describe, expect, it, vi } from 'vitest';
import type { SketchState } from '../lib/sketch/state';
import { localProjector } from '../lib/sketch/projection';
import { at, ORIGIN, ringAt } from '../lib/sketch/testGeo';
import { SKETCH_COLOURS } from '../theme';
import { addSketchLayers, basemapTextFont, EDGE_LABEL_LAYER, sketchCollection, SKETCH_SOURCE } from './sketch';

const FONT = ['Noto Sans Regular'];

function fakeMap(styleLayers: unknown[] = [{ id: 'road-name', type: 'symbol', layout: { 'text-font': FONT } }]) {
  const sources = new Map<string, unknown>();
  const layers: string[] = [];
  const map = {
    sources,
    layers,
    getSource: (id: string) => sources.get(id),
    getStyle: () => ({ layers: styleLayers }),
    addedLayers: [] as { id: string; layout?: Record<string, unknown>; paint?: Record<string, unknown> }[],
    addSource: vi.fn((id: string, spec: unknown) => {
      if (sources.has(id)) throw new Error(`There is already a source with ID "${id}"`);
      sources.set(id, spec);
    }),
    addLayer: vi.fn((layer: { id: string; layout?: Record<string, unknown>; paint?: Record<string, unknown> }) => {
      map.addedLayers.push(layer);
      if (layers.includes(layer.id)) throw new Error(`Layer "${layer.id}" already exists`);
      layers.push(layer.id);
    }),
  };
  return map;
}

describe('addSketchLayers', () => {
  it('can run twice on the same map (React StrictMode remounts the effect)', () => {
    const map = fakeMap();
    addSketchLayers(map as never);
    expect(() => addSketchLayers(map as never)).not.toThrow();
    expect(map.addSource).toHaveBeenCalledTimes(1);
    expect(map.addLayer).toHaveBeenCalledTimes(5);
    expect(map.getSource(SKETCH_SOURCE)).toBeTruthy();
  });

  it('adds the edge label layer once with the basemap text font, no new glyph stack, and collision-free placement', () => {
    const map = fakeMap();
    addSketchLayers(map as never);
    addSketchLayers(map as never);
    const labels = map.addedLayers.filter((l) => l.id === EDGE_LABEL_LAYER);
    expect(labels).toHaveLength(1);
    expect(labels[0].layout).toMatchObject({
      'text-font': FONT,
      'text-rotation-alignment': 'map',
      'text-allow-overlap': true,
      'text-ignore-placement': true,
    });
    expect(labels[0].paint).toMatchObject({ 'text-halo-color': '#FFFFFF', 'text-halo-width': 1.5, 'text-halo-blur': 0.5 });
    expect(labels[0].layout).toMatchObject({ 'text-size': 12, 'text-keep-upright': true });
    expect(JSON.stringify(labels[0].paint)).toContain('#1B2430');
    expect(labels[0].layout?.['text-offset']).toEqual([0, 0]);
    expect(labels[0].layout).not.toHaveProperty('text-translate');
    expect(labels[0].paint).not.toHaveProperty('text-translate');
    expect(JSON.stringify(labels[0].layout)).not.toContain('below');
  });

  it('adds no label layer when the basemap style has no text font to reuse', () => {
    const map = fakeMap([{ id: 'bg', type: 'background' }]);
    addSketchLayers(map as never);
    expect(map.layers).not.toContain(EDGE_LABEL_LAYER);
    expect(map.layers).toHaveLength(4);
  });
});

describe('basemapTextFont', () => {
  it('takes the first symbol layer with a plain string array font and skips expressions', () => {
    expect(
      basemapTextFont([
        { type: 'line' },
        { type: 'symbol', layout: { 'text-font': ['literal', ['A']] } },
        { type: 'symbol', layout: { 'text-font': ['Noto Sans Bold'] } },
        { type: 'symbol', layout: { 'text-font': ['Other'] } },
      ]),
    ).toEqual(['Noto Sans Bold']);
    expect(basemapTextFont([])).toBeNull();
    expect(basemapTextFont([{ type: 'symbol' }])).toBeNull();
  });
});

describe('sketchCollection edge labels', () => {
  const base = { buildingType: 't', mode: 'polyline' as const };
  const labelsOf = (state: SketchState, cursor: ReturnType<typeof at> | null) =>
    sketchCollection(state, cursor).features.filter((f) => f.properties.role === 'edgelabel');
  const tri = ringAt([[0, 0], [3, 0], [3, 4]]);

  it('labels drawn edges and the rubber band while drawing a polyline', () => {
    const l = labelsOf({ kind: 'drawing', ...base, points: tri.slice(0, 2) }, at(3, 4));
    expect(l.map((f) => f.properties.text)).toEqual(['3.0 m', '4.0 m']);
    expect(l.map((f) => f.properties.live)).toEqual([false, true]);
  });

  it('puts no per-edge labels on an in-progress freehand stroke', () => {
    expect(labelsOf({ kind: 'drawing', buildingType: 't', mode: 'freehand', points: tri }, at(9, 9))).toEqual([]);
  });

  it('keeps every edge, including the closing edge, once closed, confirmed or not', () => {
    for (const confirmed of [false, true]) {
      const state = { kind: 'closed', ...base, ring: tri, suggestions: {}, confirmed } as unknown as SketchState;
      expect(labelsOf(state, null).map((f) => f.properties.text)).toEqual(['3.0 m', '4.0 m', '5.0 m']);
    }
  });

  it('has no labels when idle', () => {
    expect(labelsOf({ kind: 'idle', ...base }, null)).toEqual([]);
  });
});

describe('edge label hiding by screen length', () => {
  const base = { buildingType: 't', mode: 'polyline' as const };
  const state = { kind: 'closed', ...base, ring: ringAt([[0, 0], [20, 0], [20, 3]]), suggestions: {}, confirmed: false } as unknown as SketchState;
  const pxPerM = (k: number) => (p: [number, number]) => {
    const [x, y] = localProjector(ORIGIN).project(p);
    return { x: x * k, y: -y * k };
  };
  const texts = (k: number) =>
    sketchCollection(state, null, pxPerM(k) as never).features.filter((f) => f.properties.role === 'edgelabel').map((f) => f.properties.text);

  it('keeps labels whose edge is longer than label width + 16px and drops shorter ones', () => {
    expect(texts(20)).toEqual(['20.0 m', '3.0 m', '20.2 m']);
    expect(texts(10)).toEqual(['20.0 m', '20.2 m']);
    expect(texts(1)).toEqual([]);
  });

  it('moves each anchor 15.5px off the edge midpoint when an unprojector is given', () => {
    const { project, unproject } = localProjector(ORIGIN);
    const k = 20;
    const proj = (p: [number, number]) => {
      const [x, y] = project(p);
      return { x: x * k, y: -y * k };
    };
    const unproj = (p: { x: number; y: number }) => unproject([p.x / k, -p.y / k]);
    const open = { kind: 'drawing', buildingType: 't', mode: 'polyline', points: ringAt([[0, 0], [20, 0]]) } as unknown as SketchState;
    const [f] = sketchCollection(open, at(20, 10), proj as never, unproj as never).features.filter((x) => x.properties.role === 'edgelabel');
    const [x, y] = (f.geometry as { coordinates: [number, number] }).coordinates;
    const anchor = proj([x, y]);
    expect(anchor.x).toBeCloseTo(200, 3);
    expect(anchor.y).toBeCloseTo(-15.5, 3);
  });

  it('keeps every label when no projector is given', () => {
    expect(sketchCollection(state, null).features.filter((f) => f.properties.role === 'edgelabel')).toHaveLength(3);
  });

  it('theme label colours use the exact tokens', () => {
    expect(SKETCH_COLOURS.labelText).toBe('#1B2430');
    expect(SKETCH_COLOURS.labelHalo).toBe('#FFFFFF');
  });
});
