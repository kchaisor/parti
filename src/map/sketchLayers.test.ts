// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { SketchState } from '../lib/sketch/state';
import { localProjector } from '../lib/sketch/projection';
import { at, ORIGIN, ringAt } from '../lib/sketch/testGeo';
import { SKETCH_COLOURS, SKETCH_STYLE } from '../theme';
import { MASS_LAYER } from './mass';
import { addSketchLayers, basemapTextFont, EDGE_LABEL_LAYER, FILL_LAYER, setSketchData, sketchCollection, sketchFillOpacity, SKETCH_SOURCE } from './sketch';

const FONT = ['Noto Sans Regular'];

function fakeMap(styleLayers: unknown[] = [{ id: 'road-name', type: 'symbol', layout: { 'text-font': FONT } }]) {
  const sources = new Map<string, unknown>();
  const layers: string[] = [];
  const map = {
    sources,
    layers,
    getSource: (id: string) => sources.get(id),
    getLayer: (id: string) => (layers.includes(id) ? {} : undefined),
    getStyle: () => ({ layers: styleLayers }),
    addedLayers: [] as { id: string; layout?: Record<string, unknown>; paint?: Record<string, unknown> }[],
    beforeIds: [] as (string | undefined)[],
    addSource: vi.fn((id: string, spec: unknown) => {
      if (sources.has(id)) throw new Error(`There is already a source with ID "${id}"`);
      sources.set(id, spec);
    }),
    addLayer: vi.fn((layer: { id: string; layout?: Record<string, unknown>; paint?: Record<string, unknown> }, beforeId?: string) => {
      map.addedLayers.push(layer);
      map.beforeIds.push(beforeId);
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
    expect(map.addLayer).toHaveBeenCalledTimes(10);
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
    expect(labels[0].paint).toMatchObject({ 'text-halo-color': SKETCH_COLOURS.labelHalo, 'text-halo-width': ['case', ['==', ['get', 'flipped'], true], SKETCH_STYLE.flippedLabelHaloWidth, SKETCH_STYLE.labelHaloWidth], 'text-halo-blur': SKETCH_STYLE.labelHaloBlur });
    expect(SKETCH_STYLE.labelHaloWidth).toBeGreaterThanOrEqual(2);
    expect(labels[0].layout).toMatchObject({ 'text-size': 12, 'text-keep-upright': true });
    expect(JSON.stringify(labels[0].paint)).toContain(SKETCH_COLOURS.labelText);
    expect(labels[0].paint).toMatchObject({ 'text-color': SKETCH_COLOURS.labelText });
    expect(labels[0].layout).toMatchObject({ 'text-pitch-alignment': 'viewport' });
    expect(labels[0].layout?.['text-offset']).toEqual([0, 0]);
    expect(labels[0].layout).not.toHaveProperty('text-translate');
    expect(labels[0].paint).not.toHaveProperty('text-translate');
    expect(JSON.stringify(labels[0].layout)).not.toContain('below');
  });

  it('adds no label layer when the basemap style has no text font to reuse', () => {
    const map = fakeMap([{ id: 'bg', type: 'background' }]);
    addSketchLayers(map as never);
    expect(map.layers).not.toContain(EDGE_LABEL_LAYER);
    expect(map.layers).toHaveLength(9);
  });
});

describe('edge label font', () => {
  const sym = (font: unknown) => ({ id: 'x', type: 'symbol', layout: { 'text-font': font } });

  it('is a regular face from the basemap, never an italic one, even when an italic stack comes first', () => {
    const font = basemapTextFont([sym(['Noto Sans Italic']), sym(['Noto Sans Bold Italic']), sym(['Noto Sans Bold']), sym(['Noto Sans Regular'])]);
    expect(font).toEqual(['Noto Sans Regular']);
    expect(font?.join(' ')).not.toMatch(/italic|oblique/i);
  });

  it('falls back to a non-italic stack, and to none when the basemap only has italics', () => {
    expect(basemapTextFont([sym(['Noto Sans Italic']), sym(['Noto Sans Bold'])])).toEqual(['Noto Sans Bold']);
    expect(basemapTextFont([sym(['Noto Sans Italic'])])).toBeNull();
  });

  it('the layer never gets an italic font and the label layer is skipped when only italics exist', () => {
    const map = fakeMap([sym(['Noto Sans Italic']), sym(['Noto Sans Regular'])]);
    addSketchLayers(map as never);
    const label = map.addedLayers.find((l) => l.id === EDGE_LABEL_LAYER);
    expect(JSON.stringify(label?.layout?.['text-font'])).not.toMatch(/italic/i);
    const none = fakeMap([sym(['Noto Sans Italic'])]);
    addSketchLayers(none as never);
    expect(none.layers).not.toContain(EDGE_LABEL_LAYER);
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

describe('sketch layer styling', () => {
  const paintOf = (id: string) => {
    const map = fakeMap();
    addSketchLayers(map as never);
    return map.addedLayers.find((l) => l.id === id)?.paint as Record<string, unknown>;
  };

  it('puts a white casing under the line and the live segment, wider than the stroke', () => {
    for (const [casing, line] of [['sketch-line-casing', 'sketch-line'], ['sketch-live-casing', 'sketch-live']]) {
      expect(paintOf(casing)['line-color']).toBe(SKETCH_COLOURS.casing);
      expect(paintOf(casing)['line-width']).toBeGreaterThan(paintOf(line)['line-width'] as number);
    }
    const map = fakeMap();
    addSketchLayers(map as never);
    const ids = map.addedLayers.map((l) => l.id);
    expect(ids.indexOf('sketch-line-casing')).toBeLessThan(ids.indexOf('sketch-line'));
    expect(ids.indexOf('sketch-live-casing')).toBeLessThan(ids.indexOf('sketch-live'));
  });

  it('draws the outline as one 2px red line, and the live preview as a 2px red dashed line over a 4px white casing at 0.9', () => {
    expect(paintOf('sketch-line')).toMatchObject({ 'line-color': ['case', ['==', ['get', 'confirmed'], true], '#5B6573', '#C62828'], 'line-width': 2 });
    expect(paintOf('sketch-live')).toMatchObject({ 'line-color': '#C62828', 'line-width': 2, 'line-dasharray': [2, 1.5] });
    expect(paintOf('sketch-live-casing')).toMatchObject({ 'line-color': SKETCH_COLOURS.casing, 'line-width': 4, 'line-opacity': 0.9 });
  });

  it('draws the waiting box footprint as a 2px #C62828 line dashed [2, 1.5] over the white casing, and the upright stroke solid 2px #C62828 over it', () => {
    expect(paintOf('sketch-waiting')).toEqual({ 'line-color': '#C62828', 'line-width': 2, 'line-dasharray': [2, 1.5] });
    expect(paintOf('sketch-line')).toMatchObject({ 'line-width': 2 });
    expect(paintOf('sketch-line-casing')).toMatchObject({ 'line-color': '#FFFFFF' });
    const map = fakeMap();
    addSketchLayers(map as never);
    const ids = map.addedLayers.map((l) => l.id);
    expect(ids.indexOf('sketch-line-casing')).toBeLessThan(ids.indexOf('sketch-waiting'));
  });

  it('fills with a light tint, white vertices with a strong stroke, a dashed red live line', () => {
    expect(paintOf('sketch-fill')).toMatchObject({ 'fill-color': SKETCH_COLOURS.fill, 'fill-opacity': SKETCH_STYLE.fillOpacity });
    expect(SKETCH_STYLE.fillOpacity).toBeGreaterThanOrEqual(0.12);
    expect(SKETCH_STYLE.fillOpacity).toBeLessThanOrEqual(0.18);
    expect(paintOf('sketch-vertex')).toMatchObject({ 'circle-color': SKETCH_COLOURS.vertex, 'circle-stroke-color': SKETCH_COLOURS.vertexStroke });
    expect(paintOf('sketch-live')).toMatchObject({ 'line-color': SKETCH_COLOURS.live, 'line-dasharray': SKETCH_STYLE.liveDash });
  });

  it('adds the guide line once: 1.5px #6D28D9 dashed [3, 2] at full opacity over a 3.5px white casing at 0.8, and no symbol layer for the snap mark', () => {
    const map = fakeMap();
    addSketchLayers(map as never);
    addSketchLayers(map as never);
    expect(map.addedLayers.filter((l) => l.id === 'sketch-guide')).toHaveLength(1);
    expect(paintOf('sketch-guide')).toMatchObject({ 'line-color': '#6D28D9', 'line-width': 1.5, 'line-dasharray': [3, 2], 'line-opacity': 1 });
    expect(paintOf('sketch-guide-casing')).toMatchObject({ 'line-color': '#FFFFFF', 'line-width': 3.5, 'line-opacity': 0.8 });
    expect(map.layers.indexOf('sketch-guide-casing')).toBeLessThan(map.layers.indexOf('sketch-guide'));
    expect(map.layers.filter((id) => /snap/.test(id))).toEqual([]);
    expect(map.addedLayers.filter((l) => l.layout && 'text-field' in l.layout).map((l) => l.id)).toEqual([EDGE_LABEL_LAYER]);
  });

  it('uses the same offset for the live label as the others: one label layer, one text colour and halo', () => {
    const map = fakeMap();
    addSketchLayers(map as never);
    const label = map.addedLayers.find((l) => l.id === EDGE_LABEL_LAYER);
    expect(label?.paint?.['text-color']).toBe(SKETCH_COLOURS.labelText);
    expect(label?.layout?.['text-offset']).toEqual([0, 0]);
  });

  it('the edge label paint is a constant ink and halo, so a clamped (red) edge never recolours its label', () => {
    const map = fakeMap();
    addSketchLayers(map as never);
    const label = map.addedLayers.find((l) => l.id === EDGE_LABEL_LAYER);
    expect(label?.paint?.['text-color']).toBe('#1B2430');
    expect(label?.paint?.['text-halo-color']).toBe('#FFFFFF');
    expect(label?.layout?.['text-size']).toBe(12);
    expect(JSON.stringify(label?.paint)).not.toMatch(/tone|clamped|highlight|#B3261E/i);
  });

  it('adds every sketch layer before the mass layer when it already exists', () => {
    const map = fakeMap();
    map.layers.push(MASS_LAYER);
    addSketchLayers(map as never);
    expect(map.beforeIds.length).toBeGreaterThan(0);
    expect(map.beforeIds.every((id) => id === MASS_LAYER)).toBe(true);
  });

  it('sets the fill layer opacity to 0 once confirmed, so a leftover fill cannot show', () => {
    const map = fakeMap() as ReturnType<typeof fakeMap> & { setPaintProperty: ReturnType<typeof vi.fn> };
    map.setPaintProperty = vi.fn();
    Object.assign(map, { project: (p: [number, number]) => ({ x: p[0], y: p[1] }), getPitch: () => 0, getCanvasContainer: () => document.createElement('div') });
    map.layers.push(FILL_LAYER);
    const closed = (confirmed: boolean) => ({ kind: 'closed', buildingType: 't', mode: 'polyline', ring: tri, suggestions: {}, confirmed }) as unknown as SketchState;
    const tri = ringAt([[0, 0], [3, 0], [3, 4]]);
    expect(sketchFillOpacity(closed(true))).toBe(0);
    expect(sketchFillOpacity(closed(false))).toBe(SKETCH_STYLE.fillOpacity);
    setSketchData(map as never, closed(true), null);
    expect(map.setPaintProperty).toHaveBeenLastCalledWith(FILL_LAYER, 'fill-opacity', 0);
  });
});

describe('selected edge label feature', () => {
  const ring = ringAt([[0, 0], [20, 0], [20, 10], [0, 10]]);
  const project = (p: [number, number]) => ({ x: p[0] * 1e7, y: -p[1] * 1e7 });
  const unproject = (p: { x: number; y: number }): [number, number] => [p.x / 1e7, -p.y / 1e7];
  const closed = (over: object) => ({ kind: 'closed', buildingType: 't', mode: 'polyline', ring, suggestions: {}, confirmed: true, ...over }) as unknown as SketchState;
  const selectedTexts = (state: SketchState, hidden: Parameters<typeof sketchCollection>[6] = null) =>
    sketchCollection(state, null, project, unproject, null, null, hidden).features.filter((f) => f.properties.role === 'edgelabel' && f.properties.selected).length;

  it('marks only the selected edge label of a confirmed ring, so it draws from the layer above the mass', () => {
    expect(selectedTexts(closed({}))).toBe(0);
    expect(selectedTexts(closed({ selectedEdge: 1 }))).toBe(1);
    expect(selectedTexts(closed({ selectedEdge: 1, confirmed: false }))).toBe(0);
  });

  it('leaves a hidden selected edge on the ordinary label layer', () => {
    const hidden = { edges: [false, true, false, false], vertices: [false, false, false, false] };
    expect(selectedTexts(closed({ selectedEdge: 1 }), hidden)).toBe(0);
    expect(selectedTexts(closed({ selectedEdge: 0 }), hidden)).toBe(1);
  });
});

describe('sketchCollection snap guide', () => {
  const open = { kind: 'drawing', buildingType: 't', mode: 'polyline', points: ringAt([[0, 0], [5, 0]]) } as unknown as SketchState;
  const edge: [[number, number], [number, number]] = [at(-10, 8), at(30, 8)];
  const roles = (snap: Parameters<typeof sketchCollection>[4]) =>
    sketchCollection(open, at(5, 8), undefined, undefined, snap).features.filter((f) => f.properties.role === 'guide' || f.properties.role === ('snapmark' as never));

  it('adds a guide along the reference edge while locked and no map feature for the mark (it is an HTML pill)', () => {
    expect(roles({ kind: 'perpendicular', edge }).map((x) => x.properties.role)).toEqual(['guide']);
    expect(roles({ kind: 'parallel', edge }).map((x) => x.properties.role)).toEqual(['guide']);
  });

  it('adds nothing when no lock, and nothing without a cursor', () => {
    expect(roles(null)).toEqual([]);
    expect(roles({ kind: null, edge: null })).toEqual([]);
    expect(sketchCollection(open, null, undefined, undefined, { kind: 'parallel', edge }).features.some((f) => f.properties.role === 'guide')).toBe(false);
  });
});
