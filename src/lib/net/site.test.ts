import { afterEach, describe, expect, it, vi } from 'vitest';
import { lookupSite } from './site';

const feature = (properties: object, type: string, coordinates: unknown) => ({ type: 'Feature', properties, geometry: { type, coordinates } });
const line = [[144.9, -37.8], [144.91, -37.8]];
const pages: Record<string, unknown[]> = {
  Vicmap_Transport: [
    feature({ ezi_road_name_label: 'Bennie Street', feature_type_code: 'road' }, 'LineString', line),
    feature({ ezi_road_name_label: 'Unnamed', feature_type_code: 'road' }, 'MultiLineString', [line, line]),
    feature({ ezi_road_name_label: 'R O W Y', feature_type_code: 'road' }, 'LineString', line),
    feature({ ezi_road_name_label: 'Upfield Bike Path', feature_type_code: 'trail' }, 'LineString', line),
    feature({ ezi_road_name_label: 'Monash Freeway', feature_type_code: 'road' }, 'LineString', line),
  ],
  Vicmap_Vegetation: [
    feature({ canopy_radius_m: 3.73, height_m: 4.74, source_begin_date: '2019-10-23' }, 'Point', line[0]),
    feature({ canopy_radius_m: null, height_m: 4 }, 'Point', line[0]),
  ],
  Vicmap_Elevation: [feature({ altitude: 46 }, 'LineString', line)],
};
const reply = (failing = '') =>
  vi.stubGlobal('fetch', vi.fn(async (url: URL) => {
    if (failing && String(url).includes(failing)) return new Response('', { status: 503 });
    const key = Object.keys(pages).find((k) => String(url).includes(k));
    return Response.json({ features: key ? pages[key] : [] });
  }));
const look = () => lookupSite([144.9, -37.81, 144.91, -37.8], new AbortController().signal);

afterEach(() => vi.unstubAllGlobals());

describe('lookupSite', () => {
  it('reads each layer, leaving out paths, freeways and trees with no size', async () => {
    reply();
    const s = await look();
    expect(s.roads.state === 'ok' && s.roads.items.map((r) => r.name)).toEqual(['Bennie Street', null, null, null]);
    expect(s.trees).toEqual({ state: 'ok', items: [{ at: line[0], canopyRadiusM: 3.73, heightM: 4.74, year: '2019' }] });
    expect(s.contours).toEqual({ state: 'ok', items: [{ altitudeM: 46, line }] });
    expect(fetch).toHaveBeenCalledTimes(6);
  });

  it('keeps the layers that load when one fails, and says why', async () => {
    reply('Vicmap_Vegetation');
    const s = await look();
    expect(s.trees).toEqual({ state: 'failed', message: 'Vicmap service returned HTTP 503' });
    expect(s.roads.state).toBe('ok');
  });
});
