import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { PARCEL_COLOURS, PARCEL_LINE_COLOURS, PARCEL_STYLE } from '../theme';
import { addParcelLayers, PARCEL_FILL } from './layers';
import { DRAPED } from './draped';

describe('addParcelLayers', () => {
  const added: { id: string; paint: Record<string, unknown> }[] = [];
  const map = { addSource: vi.fn(), addLayer: vi.fn((l: (typeof added)[number]) => added.push(l)) };
  addParcelLayers(map as never);
  const paint = (id: string) => added.find((l) => l.id === id)!.paint;

  it('tints selected, hovered and idle parcels from the theme', () => {
    expect(paint(PARCEL_FILL)['fill-opacity']).toEqual([
      'case',
      ['boolean', ['feature-state', 'selected'], false],
      PARCEL_STYLE.selectedOpacity,
      ['boolean', ['feature-state', 'hover'], false],
      PARCEL_STYLE.hoverOpacity,
      PARCEL_STYLE.idleOpacity,
    ]);
    expect(JSON.stringify(paint(PARCEL_FILL)['fill-color'])).toContain(PARCEL_COLOURS.selectedFill);
    expect(JSON.stringify(paint(PARCEL_FILL)['fill-color'])).toContain(PARCEL_COLOURS.hoverFill);
  });

  it('outlines the selected parcel 3px in the dark blue', () => {
    expect(paint('parcels-selected-line')).toEqual({
      'line-color': PARCEL_COLOURS.selectedLine,
      'line-width': 3,
      'line-opacity': ['case', ['boolean', ['feature-state', 'selected'], false], 1, 0],
    });
  });

  it('keeps every other outline one plain colour, so it can fade with the map', () => {
    expect(paint('parcels-line')).toEqual({ 'line-color': PARCEL_LINE_COLOURS.dark, 'line-width': 1 });
  });
});

describe('sources drawn flat on the ground', () => {
  it('are all cut deeper than the map zooms, or changes to them do not show on shaped ground', () => {
    const files = readdirSync(import.meta.dirname).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    const plain = files.flatMap((f) => [...readFileSync(join(import.meta.dirname, f), 'utf8').matchAll(/addSource\((\w+), \{ type: 'geojson'/g)].map((m) => `${f} ${m[1]}`));
    // Only these two stand up from the ground.
    expect(plain.sort()).toEqual(['mass.ts MASS_SOURCE', 'surroundings.ts SOURCE']);
    expect(DRAPED.maxzoom).toBeGreaterThan(20);
  });
});
