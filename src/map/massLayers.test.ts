import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { planApartments } from '../lib/sketch/apartments';
import { openEntrances } from '../lib/sketch/entrances';
import { ringAt } from '../lib/sketch/testGeo';
import { addMassLayers, apartmentCollection, attachMassView, isPlanPitch, massCollection, massParts, massPlanCollection, setMassData, standingOn, whiteDrawing, MASS_LAYER, MASS_PLAN_LAYER, MASS_PLAN_SOURCE, MASS_SOURCE, syncMassView } from './mass';
import { facingOf } from '../lib/sketch/roofs';
import { localProjector } from '../lib/sketch/projection';
import { defaultSuggestions } from '../lib/sketch/mass';
import { sketchCollection, SKETCH_SOURCE } from './sketch';
import { roofBuffers } from './roofLayer';
import { MASS_COLOURS, MASS_SELECTED_COLOURS, MASS_STYLE, PLAN_COLOURS, SKETCH_COLOURS, WHITE_VIEW_COLOURS } from '../theme';
import { MASS_STOREY_GAP_M } from '../lib/sketch/mass';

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

const SELECTED_TONE = ['case', ['==', ['get', 'tone'], 1], MASS_SELECTED_COLOURS.toneB, MASS_SELECTED_COLOURS.toneA];

describe('massParts', () => {
  it('makes the building of its apartments, up to the floor shown', () => {
    const ring = ringAt([[0, 0], [40, 0], [40, 18], [0, 18]]);
    const plan = planApartments(ring, [{ path: '', ring, storeys: 4 }], 3);
    if (plan.kind !== 'ok') throw new Error(plan.reason);
    const heights = (top: number) => Math.max(...apartmentCollection(plan.floors, 3, top).features.map((f) => f.properties.height));
    expect([heights(Infinity), heights(2)]).toEqual([12, 6]);
    const [f] = plan.floors;
    expect(apartmentCollection(plan.floors, 3, 1).features).toHaveLength(f.homes.length + f.corridors.length + f.cores.length + f.spare.length);
    const [ground] = openEntrances(plan, undefined, 180, [{ floor: 1, use: 'townhouses' }]).floors;
    const drawn = apartmentCollection([ground], 3, 2).features;
    expect(drawn).toHaveLength(2 * (ground.premises.length + ground.corridors.length + ground.lobbies.length + ground.cores.length + ground.spare.length));
    // A townhouse keeps one tint over both of its floors.
    const homes = drawn.filter((d) => JSON.stringify(d.geometry.coordinates[0][0]) === JSON.stringify(ground.premises[0].ring[0]) && d.geometry.coordinates[0].length === ground.premises[0].ring.length + 1);
    expect(new Set(homes.map((d) => d.properties.colour)).size).toBe(1);
  });

  it('stacks each block to its own height and marks only the selected one', () => {
    const square: [number, number][] = [[0, 0], [1, 0], [1, 1]];
    const { features } = massParts([{ rings: [square], storeys: 1 }, { rings: [square], storeys: 3, selected: true }], 3);
    expect(features.map((f) => f.properties.height)).toEqual([3, 3, 6, 9]);
    expect(features.map((f) => 'selected' in f.properties)).toEqual([false, true, true, true]);
  });
});

describe('a building on shaped ground', () => {
  const parts = [{ rings: [ringAt([[0, 0], [12, 0], [12, 8], [6, 8], [6, 14], [0, 14]])], storeys: 2 }];
  const { faces } = standingOn(massParts(parts, 3).features, { parts, heights: 3, footing: { baseM: 1.5, lowM: 0.2 } });

  it('stands every floor on one level, with a base that runs into the lowest ground', () => {
    const zs = (still: boolean) => faces.filter((f) => !!f.still === still).flatMap((f) => f.points.map((p) => p.z));
    expect([...new Set(zs(false))].sort((a, b) => a - b)).toEqual([1.5, 4.5, 7.5]);
    expect([Math.min(...zs(true)), Math.max(...zs(true))]).toEqual([-0.8, 1.5]);
  });

  it('faces its walls out and its roofs up, so the light falls on the right side', () => {
    const { project } = localProjector([...parts[0].rings[0]][0]);
    const facing = (f: (typeof faces)[number]) => facingOf(f.points.map((p) => [...project(p.at), p.z]));
    const south = faces.filter((f) => new Set(f.points.map((p) => p.z)).size > 1 && f.points.every((p) => Math.abs(project(p.at)[1]) < 0.01));
    expect(south.length).toBe(3);
    south.forEach((f) => expect(facing(f)[1]).toBeCloseTo(-1, 3));
    faces.filter((f) => new Set(f.points.map((p) => p.z)).size === 1).forEach((f) => expect(facing(f)[2]).toBeCloseTo(1, 3));
  });
});

describe('the white view', () => {
  const ring = ringAt([[0, 0], [40, 0], [40, 18], [0, 18]]);
  const plan = planApartments(ring, [{ path: '', ring, storeys: 4 }], 3);
  if (plan.kind !== 'ok') throw new Error(plan.reason);
  const core = plan.floors[0].cores[0].ring;
  const building = { parts: [{ rings: [ring], path: '', storeys: 4, selected: true }], heights: 3, homes: plan.floors, heads: [{ path: '', ring: core, from: 5, storeys: 5 }] };

  it('paints rooms, cores, the picked block and the base white, and keeps the outline of what is picked', () => {
    for (const footing of [undefined, { baseM: 1.5, lowM: 0.2 }]) {
      const { faces, lines } = whiteDrawing({ ...building, footing });
      expect(new Set(faces.map((f) => f.colour))).toEqual(new Set([WHITE_VIEW_COLOURS.building]));
      expect(new Set(lines.map((l) => l.colour))).toEqual(new Set([WHITE_VIEW_COLOURS.edge, PLAN_COLOURS.selected]));
      const zs = faces.flatMap((f) => f.points.map((p) => p.z));
      expect(Math.min(...zs)).toBeCloseTo(footing ? -0.8 : 0, 9);
      expect(Math.max(...zs)).toBeCloseTo(15 + (footing?.baseM ?? 0), 9);
    }
  });

  it('shades all four walls and the roof differently, so every corner shows', () => {
    const { faces } = whiteDrawing({ parts: [{ rings: [ring], storeys: 4 }], heights: 3, bare: true });
    const data = roofBuffers({ faces, lines: [] })!.faces;
    const shades = new Set(Array.from({ length: data.length / 8 }, (_, i) => data[i * 8 + 3].toFixed(2)));
    expect(shades.size).toBe(5);
  });

  it('takes the coloured building off the map while it is on, and puts it back after', () => {
    const visibility: Record<string, unknown> = {};
    const map = { ...fakeMap(), getPitch: () => 60, setLayoutProperty: (id: string, _name: string, value: unknown) => (visibility[id] = value) };
    addMassLayers(map as never);
    for (const [white, shown] of [[true, 'none'], [false, 'visible']] as const) {
      map.getSource = () => undefined;
      setMassData(map as never, [building], Infinity, true, white);
      expect(visibility[MASS_LAYER]).toBe(shown);
    }
  });
});

describe('addMassLayers', () => {
  it('can run twice on the same map (React StrictMode remounts the effect)', () => {
    const map = fakeMap();
    addMassLayers(map as never);
    expect(() => addMassLayers(map as never)).not.toThrow();
    expect(map.addSource).toHaveBeenCalledTimes(2);
    expect(map.addLayer).toHaveBeenCalledTimes(3);
  });

  it('recovers when the source exists but the layer does not', () => {
    const map = fakeMap();
    map.addSource(MASS_SOURCE, {});
    expect(() => addMassLayers(map as never)).not.toThrow();
    expect(map.addLayer).toHaveBeenCalledTimes(3);
  });

  it('uses its own ids, extrudes each block from its base to its height property', () => {
    const map = fakeMap();
    addMassLayers(map as never);
    const layer = map.addLayer.mock.calls.map((c) => c[0]).find((l: { id: string }) => l.id === MASS_LAYER) as { id: string; type: string; source: string; paint: Record<string, unknown> };
    expect(MASS_SOURCE).not.toBe(SKETCH_SOURCE);
    expect(MASS_LAYER).not.toMatch(/^sketch/);
    expect(layer).toMatchObject({ id: MASS_LAYER, type: 'fill-extrusion', source: MASS_SOURCE });
    expect(layer.paint['fill-extrusion-base']).toEqual(['get', 'base']);
    expect(layer.paint['fill-extrusion-height']).toEqual(['get', 'height']);
    expect(layer.paint['fill-extrusion-color']).toEqual(['case', ['has', 'colour'], ['get', 'colour'], ['==', ['get', 'selected'], true], SELECTED_TONE, ['==', ['get', 'tone'], 1], MASS_COLOURS.toneB, MASS_COLOURS.toneA]);
    expect(layer.paint['fill-extrusion-opacity']).toBe(MASS_STYLE.opacity);
    expect(layer.paint['fill-extrusion-vertical-gradient']).toBe(true);
    expect(MASS_STYLE.opacity).toBeGreaterThanOrEqual(0.9);
  });
});

describe('massCollection', () => {
  const ring: [number, number][] = [[0, 0], [1, 0], [1, 1]];

  it('is empty without rings', () => {
    expect(massCollection(null, 4, 3).features).toEqual([]);
  });

  it('emits rings x storeys closed features with base, height and tone', () => {
    const c = massCollection([ring, ring], 4, 3);
    expect(c.features).toHaveLength(8);
    expect(c.features[0].geometry.coordinates[0]).toHaveLength(4);
    expect(c.features[0].geometry.coordinates[0][3]).toEqual(ring[0]);
    const first = c.features.slice(0, 4).map((f) => f.properties);
    expect(first.map((p) => p.base)).toEqual([0, 3, 6, 9]);
    expect(MASS_STOREY_GAP_M).toBe(0);
    expect(first.map((p) => p.height)).toEqual([3, 6, 9, 12]);
    first.forEach((p, i) => i > 0 && expect(p.base).toBe(first[i - 1].height));
    expect(first.map((p) => p.tone)).toEqual([0, 1, 0, 1]);
    expect(c.features.slice(4).map((f) => f.properties)).toEqual(first);
  });

  it('a single storey is one block; an invalid count gives none', () => {
    expect(massCollection([ring], 1, 3).features).toHaveLength(1);
    expect(massCollection([ring], 1.5, 3).features).toEqual([]);
  });
});

describe('sketchCollection once confirmed', () => {
  const closed = (confirmed: boolean) => ({
    kind: 'closed' as const, buildingType: 'x', mode: 'polyline' as const,
    ring: [[0, 0], [1, 0], [1, 1]] as [number, number][], suggestions: defaultSuggestions(), confirmed,
  });
  const roles = (confirmed: boolean) => sketchCollection(closed(confirmed), null).features.filter((f) => f.properties.role !== 'edgelabel').map((f) => f.properties.role);

  it('omits the flat fill and the white casing once confirmed but keeps the outline', () => {
    expect(roles(false)).toEqual(['fill', 'casing', 'line']);
    expect(roles(true)).toEqual(['line']);
  });

  it('marks the confirmed outline so it takes the single confirmed colour, and leaves the drawn outline alone', () => {
    const line = (confirmed: boolean) => sketchCollection(closed(confirmed), null).features.find((f) => f.properties.role === 'line')!.properties;
    expect(line(true)).toEqual({ role: 'line', confirmed: true });
    expect(line(false)).toEqual({ role: 'line' });
    expect(SKETCH_COLOURS.confirmedLine).toBe('#5B6573');
    expect(SKETCH_COLOURS.line).toBe('#C62828');
  });
});

describe('plan view: flat fill of the exact ring instead of the extrusion', () => {
  const ring: [number, number][] = [[144.98, -37.8], [144.9801, -37.8], [144.9801, -37.8001], [144.98, -37.8001]];

  it('the fill polygon is the footprint ring, closed, with no buffer or offset', () => {
    const c = massPlanCollection([ring], 4, 3);
    expect(c.features).toHaveLength(1);
    expect(c.features[0].geometry.coordinates).toEqual([[...ring, ring[0]]]);
    expect(c.features[0].geometry.coordinates).toEqual(massCollection([ring], 4, 3).features[0].geometry.coordinates);
  });

  it('takes the top storey tone and is empty without a valid mass', () => {
    expect(massPlanCollection([ring], 4, 3).features[0].properties.tone).toBe(1);
    expect(massPlanCollection([ring], 3, 3).features[0].properties.tone).toBe(0);
    expect(massPlanCollection(null, 4, 3).features).toEqual([]);
    expect(massPlanCollection([ring], 0, 3).features).toEqual([]);
  });

  it('the fill layer is opaque, unshifted, hidden until plan, and sits under the sketch layers', () => {
    const map = fakeMap();
    addMassLayers(map as never, 'sketch-fill');
    const fill = map.addLayer.mock.calls.map((c) => c[0]).find((l: { id: string }) => l.id === MASS_PLAN_LAYER) as unknown as { type: string; source: string; layout: Record<string, unknown>; paint: Record<string, unknown> };
    expect(fill).toMatchObject({ type: 'fill', source: MASS_PLAN_SOURCE, layout: { visibility: 'none' } });
    expect(fill.paint['fill-opacity']).toBe(1);
    expect(fill.paint['fill-color']).toEqual(['case', ['has', 'colour'], ['get', 'colour'], ['==', ['get', 'selected'], true], SELECTED_TONE, ['==', ['get', 'tone'], 1], MASS_COLOURS.toneB, MASS_COLOURS.toneA]);
    for (const key of Object.keys(fill.paint)) expect(key).not.toMatch(/translate|outline|pattern/);
  });

  const pitchMap = (pitch: number) => {
    const handlers = new Set<() => void>();
    const vis: Record<string, unknown> = {};
    return {
      pitch,
      handlers,
      vis,
      getPitch() { return this.pitch; },
      getLayer: () => ({}),
      setLayoutProperty: (id: string, _n: string, v: unknown) => (vis[id] = v),
      on: (_t: 'pitch', fn: () => void) => handlers.add(fn),
      off: (_t: 'pitch', fn: () => void) => handlers.delete(fn),
    };
  };

  it('the extrusion is hidden in plan and the fill is shown; pitched, the reverse', () => {
    expect(MASS_STYLE.planPitchDeg).toBe(1);
    expect(isPlanPitch(0)).toBe(true);
    expect(isPlanPitch(0.99)).toBe(true);
    expect(isPlanPitch(1)).toBe(false);
    const m = pitchMap(0);
    syncMassView(m);
    expect(m.vis).toEqual({ [MASS_LAYER]: 'none', [MASS_PLAN_LAYER]: 'visible' });
    m.pitch = 45;
    syncMassView(m);
    expect(m.vis).toEqual({ [MASS_LAYER]: 'visible', [MASS_PLAN_LAYER]: 'none' });
  });

  it('follows pitch events until detached', () => {
    const m = pitchMap(60);
    const detach = attachMassView(m);
    expect(m.vis[MASS_LAYER]).toBe('visible');
    m.pitch = 0;
    m.handlers.forEach((f) => f());
    expect(m.vis[MASS_LAYER]).toBe('none');
    detach();
    expect(m.handlers.size).toBe(0);
  });

  it('the plan fill is drawn only, never a hit area: the pull module reads neither the layer nor the source', () => {
    const pull = readFileSync(join(__dirname, 'pullEdge.ts'), 'utf8');
    expect(pull).not.toMatch(/MASS_PLAN|mass-plan|queryRenderedFeatures/);
  });
});
