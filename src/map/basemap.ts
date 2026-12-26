import type { LayerSpecification, Map as MapLibreMap, StyleSpecification } from 'maplibre-gl';
import { BASEMAP_COLOURS, type MapTheme } from '../theme';

interface BasemapLayer {
  type: string;
  'source-layer'?: string;
}
interface NamedLayer extends BasemapLayer {
  id: string;
}

export function withoutExtrusions<T extends { type: string }>(layers: readonly T[]): T[] {
  return layers.filter((layer) => layer.type !== 'fill-extrusion');
}

export function withoutPoi<T extends BasemapLayer>(layers: readonly T[]): T[] {
  return layers.filter((layer) => layer['source-layer'] !== 'poi');
}

/** Pictures keep their own colours, so they can't follow the theme: relief, patterns, road shields and one-way arrows. */
export function withoutPictures<T extends BasemapLayer & { paint?: object; layout?: object }>(layers: readonly T[]): T[] {
  const roadIcon = (l: T) => /^transportation/.test(l['source-layer'] ?? '') && 'icon-image' in (l.layout ?? {});
  return layers.filter((l) => l.type !== 'raster' && !('fill-pattern' in (l.paint ?? {})) && !roadIcon(l));
}

type Role = keyof (typeof BASEMAP_COLOURS)['dark'];

function roleOf({ id, type, 'source-layer': from = '' }: NamedLayer): Role {
  if (type === 'background') return 'ground';
  if (type === 'symbol') return /^water/.test(from) ? 'waterLabel' : 'label';
  if (/^water/.test(from)) return 'water';
  if (from === 'building' || from === 'boundary') return from;
  if (from === 'transportation') {
    if (/casing/.test(id)) return 'casing';
    if (/rail/.test(id)) return 'rail';
    if (/path|pedestrian/.test(id)) return 'path';
    return /motorway|trunk|primary|secondary/.test(id) ? 'major' : 'minor';
  }
  return from === 'park' || /wood|grass|pitch|cemetery/.test(id) ? 'green' : 'area';
}

/** One plain colour each, because MapLibre can only fade between plain colours. */
export function themeColours(layer: NamedLayer, theme: MapTheme): Record<string, string> {
  const colours = BASEMAP_COLOURS[theme];
  const colour = colours[roleOf(layer)];
  switch (layer.type) {
    case 'background':
      return { 'background-color': colour };
    case 'fill':
      return { 'fill-color': colour, 'fill-outline-color': colour };
    case 'line':
      return { 'line-color': colour };
    case 'symbol':
      return { 'text-color': colour, 'text-halo-color': colours.halo };
    default:
      return {};
  }
}

/** The basemap as Parti draws it, themed before its first frame. */
export function themedStyle(style: StyleSpecification, theme: MapTheme): StyleSpecification {
  const layers = withoutPictures(withoutPoi(withoutExtrusions(style.layers)));
  return { ...style, layers: layers.map((l) => ({ ...l, paint: { ...l.paint, ...themeColours(l, theme) } }) as LayerSpecification) };
}

interface ThemedMap {
  getStyle(): { layers: NamedLayer[] };
  setPaintProperty(id: string, name: string, value: unknown): unknown;
}

export function setBasemapTheme(map: ThemedMap, theme: MapTheme, fadeMs: number): void {
  for (const layer of map.getStyle().layers) {
    if (layer.type !== 'background' && !('source-layer' in layer)) continue;
    for (const [name, colour] of Object.entries(themeColours(layer, theme))) {
      map.setPaintProperty(layer.id, `${name}-transition`, { duration: fadeMs });
      map.setPaintProperty(layer.id, name, colour);
    }
  }
}

/** The basemap source that has building outlines. */
export function buildingSource(map: Pick<MapLibreMap, 'getStyle'>): string | null {
  const layer = map.getStyle().layers.find((l) => 'source-layer' in l && l['source-layer'] === 'building');
  return layer && 'source' in layer && typeof layer.source === 'string' ? layer.source : null;
}
