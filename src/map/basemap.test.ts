import { describe, expect, it, vi } from 'vitest';
import { contrastRatio, WCAG_AA_TEXT } from '../lib/contrast';
import { BASEMAP_COLOURS, type MapTheme } from '../theme';
import { buildingSource, setBasemapTheme, themedStyle, withoutExtrusions, withoutPoi } from './basemap';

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

describe('the dark and light basemap', () => {
  const vector = { source: 'tiles', 'source-layer': 'transportation' };
  const style = {
    version: 8,
    sources: {},
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#fff' } },
      { id: 'relief', type: 'raster', source: 'relief' },
      { id: 'wetland', type: 'fill', source: 'tiles', 'source-layer': 'landcover', paint: { 'fill-pattern': 'wetland' } },
      { id: 'water', type: 'fill', source: 'tiles', 'source-layer': 'water', paint: { 'fill-color': 'blue' } },
      { id: 'road_minor_casing', type: 'line', ...vector, paint: { 'line-color': ['interpolate', ['linear'], ['zoom'], 5, 'red', 9, 'blue'], 'line-width': 4 } },
      { id: 'road_trunk_primary', type: 'line', ...vector, paint: {} },
      { id: 'arrow', type: 'symbol', ...vector, layout: { 'icon-image': 'arrow' } },
      { id: 'building', type: 'fill', source: 'tiles', 'source-layer': 'building', paint: {} },
      { id: 'building-3d', type: 'fill-extrusion', source: 'tiles', 'source-layer': 'building', paint: {} },
      { id: 'poi', type: 'symbol', source: 'tiles', 'source-layer': 'poi' },
      { id: 'street-name', type: 'symbol', source: 'tiles', 'source-layer': 'transportation_name', paint: { 'text-halo-width': 1 } },
    ],
  } as unknown as Parameters<typeof themedStyle>[0];

  it('starts dark, without the pictures, the extrusions or the points of interest', () => {
    const layers = themedStyle(style, 'dark').layers;
    expect(layers.map((l) => l.id)).toEqual(['background', 'water', 'road_minor_casing', 'road_trunk_primary', 'building', 'street-name']);
    const paint = (id: string) => layers.find((l) => l.id === id)!.paint;
    const { ground, water, casing, major, label, halo } = BASEMAP_COLOURS.dark;
    expect(paint('background')).toEqual({ 'background-color': ground });
    expect(paint('water')).toEqual({ 'fill-color': water, 'fill-outline-color': water });
    expect(paint('road_minor_casing')).toEqual({ 'line-color': casing, 'line-width': 4 });
    expect(paint('road_trunk_primary')).toEqual({ 'line-color': major });
    expect(paint('street-name')).toEqual({ 'text-color': label, 'text-halo-color': halo, 'text-halo-width': 1 });
  });

  it('fades every basemap colour, and leaves the layers Parti drew alone', () => {
    const layers = [...themedStyle(style, 'dark').layers, { id: 'parcels-line', type: 'line', source: 'parcels', paint: {} }];
    const setPaintProperty = vi.fn();
    setBasemapTheme({ getStyle: () => ({ layers }), setPaintProperty }, 'light', 2400);
    expect(setPaintProperty).toHaveBeenCalledWith('water', 'fill-color-transition', { duration: 2400 });
    expect(setPaintProperty).toHaveBeenCalledWith('water', 'fill-color', BASEMAP_COLOURS.light.water);
    expect(setPaintProperty.mock.calls.filter(([id]) => id === 'parcels-line')).toEqual([]);
  });

  it('finds the source that holds the buildings', () => {
    expect(buildingSource({ getStyle: () => themedStyle(style, 'dark') })).toBe('tiles');
    expect(buildingSource({ getStyle: () => ({ ...style, layers: [] }) })).toBeNull();
  });

  it.each(['dark', 'light'] as MapTheme[])('keeps %s street names readable', (theme) => {
    expect(contrastRatio(BASEMAP_COLOURS[theme].label, BASEMAP_COLOURS[theme].halo)).toBeGreaterThanOrEqual(WCAG_AA_TEXT);
  });
});
