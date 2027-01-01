import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import { geometryBounds, type PolygonGeometry, type Position } from '../lib/geo';
import { itemsOf, type SiteData } from '../lib/site';
import { localProjector } from '../lib/sketch/projection';
import { isCanopyTree } from '../lib/sketch/siteFacts';
import { SITE_COLOURS, SITE_STYLE } from '../theme';
import { DRAPED } from './draped';
import { basemapTextFont } from './sketch';

export const SITE_SOURCE = 'site';
/** Contours are drawn this far past the lot. */
const CONTOUR_MARGIN_DEG = 0.0004;

type Role = 'tree' | 'trunk' | 'easement' | 'contour';
interface SiteFeature {
  type: 'Feature';
  properties: { role: Role; large?: boolean; text?: string };
  geometry: { type: 'Polygon'; coordinates: Position[][] } | { type: 'LineString'; coordinates: Position[] } | { type: 'Point'; coordinates: Position };
}
interface SiteCollection {
  type: 'FeatureCollection';
  features: SiteFeature[];
}

function circle(at: Position, radiusM: number): Position[] {
  const { unproject } = localProjector(at);
  return Array.from({ length: 33 }, (_, i) => {
    const turn = ((i % 32) / 16) * Math.PI;
    return unproject([radiusM * Math.cos(turn), radiusM * Math.sin(turn)]);
  });
}

/** The stretches of a line that stay near the lot. A contour can run for kilometres. */
function near(line: Position[], parcel: PolygonGeometry): Position[][] {
  const [w, s, e, n] = geometryBounds(parcel);
  const m = CONTOUR_MARGIN_DEG;
  const runs: Position[][] = [[]];
  for (const p of line) {
    if (p[0] >= w - m && p[0] <= e + m && p[1] >= s - m && p[1] <= n + m) runs[runs.length - 1].push(p);
    else if (runs[runs.length - 1].length) runs.push([]);
  }
  return runs.filter((r) => r.length > 1);
}

export function siteCollection(parcel: PolygonGeometry | null, site: SiteData | null): SiteCollection {
  if (!parcel || !site) return { type: 'FeatureCollection', features: [] };
  const line = (role: Role, coordinates: Position[], text?: string): SiteFeature => ({ type: 'Feature', properties: { role, ...(text ? { text } : {}) }, geometry: { type: 'LineString', coordinates } });
  return {
    type: 'FeatureCollection',
    features: [
      ...itemsOf(site.contours).flatMap((c) => near(c.line, parcel).map((l) => line('contour', l, `${c.altitudeM} m`))),
      ...itemsOf(site.easements).map((l) => line('easement', l)),
      ...itemsOf(site.trees).flatMap((t): SiteFeature[] => [
        { type: 'Feature', properties: { role: 'tree', large: isCanopyTree(t) }, geometry: { type: 'Polygon', coordinates: [circle(t.at, t.canopyRadiusM)] } },
        { type: 'Feature', properties: { role: 'trunk' }, geometry: { type: 'Point', coordinates: t.at } },
      ]),
    ],
  };
}

export function addSiteLayers(map: MapLibreMap): void {
  map.addSource(SITE_SOURCE, { ...DRAPED, data: siteCollection(null, null) });
  const only = (role: Role): ['==', ['get', string], string] => ['==', ['get', 'role'], role];
  const { contour, easement, tree } = SITE_COLOURS;
  map.addLayer({ id: 'site-contour', type: 'line', source: SITE_SOURCE, filter: only('contour'), paint: { 'line-color': contour, 'line-width': SITE_STYLE.contourWidth } });
  map.addLayer({
    id: 'site-tree',
    type: 'fill',
    source: SITE_SOURCE,
    filter: only('tree'),
    paint: { 'fill-color': tree, 'fill-opacity': ['case', ['get', 'large'], SITE_STYLE.largeTreeOpacity, SITE_STYLE.treeOpacity] },
  });
  map.addLayer({ id: 'site-tree-edge', type: 'line', source: SITE_SOURCE, filter: only('tree'), paint: { 'line-color': tree, 'line-width': ['case', ['get', 'large'], 2, 1] } });
  map.addLayer({ id: 'site-trunk', type: 'circle', source: SITE_SOURCE, filter: only('trunk'), paint: { 'circle-color': tree, 'circle-radius': SITE_STYLE.trunkRadius } });
  map.addLayer({
    id: 'site-easement',
    type: 'line',
    source: SITE_SOURCE,
    filter: only('easement'),
    paint: { 'line-color': easement, 'line-width': SITE_STYLE.easementWidth, 'line-dasharray': SITE_STYLE.easementDash },
  });
  const font = basemapTextFont(map.getStyle().layers as Parameters<typeof basemapTextFont>[0]);
  if (!font) return;
  map.addLayer({
    id: 'site-contour-label',
    type: 'symbol',
    source: SITE_SOURCE,
    filter: only('contour'),
    layout: { 'symbol-placement': 'line', 'symbol-spacing': 160, 'text-field': ['get', 'text'], 'text-font': font, 'text-size': 11 },
    paint: { 'text-color': contour, 'text-halo-color': SITE_COLOURS.halo, 'text-halo-width': 1.5 },
  });
}

export function setSiteData(map: MapLibreMap, parcel: PolygonGeometry | null, site: SiteData | null): void {
  (map.getSource(SITE_SOURCE) as GeoJSONSource | undefined)?.setData(siteCollection(parcel, site));
}
