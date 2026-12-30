import { addProtocol, type GeoJSONSource, type Map as MapLibreMap, type MapSourceDataEvent } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { footingOf, type Ground } from '../lib/ground';
import { SITE_COLOURS, SITE_STYLE } from '../theme';
import { DRAPED } from './draped';
import { VERTEX_LAYER } from './sketch';

const PROTOCOL = 'ground';
const TILE_PX = 256;
/** Tiles this deep have a height about every metre, finer than the contours can tell. */
const DEEPEST_ZOOM = 17;
const SHALLOWEST_ZOOM = 12;
const CONTOUR_SOURCE = 'ground-contours';
const CONTOUR_LAYER = 'ground-contour';
/** The site's dots and labels, which go above the flat parts of the sketch. */
const MARKS = ['site-trunk', 'site-contour-label'];

interface Shown {
  ground: Ground;
  source: string;
  stop: () => void;
}
const shown = new WeakMap<object, Shown>();
/** What the tiles are cut from, by the number in their address. */
const grounds = new Map<string, Ground>();
let made = 0;

/** The shaped ground a map is showing, or null where it is flat. */
export const groundOn = (map: object): Ground | null => shown.get(map)?.ground ?? null;

/** The level of a building's ground floor on the map's own scale, where 0 is the ground in the middle of the lot. */
export function baseOf(map: object, ring: Position[]): number {
  const ground = groundOn(map);
  return ground ? footingOf(ground, ring).floorM - ground.datumM : 0;
}

const lngAt = (x: number, z: number) => (x / 2 ** z) * 360 - 180;
const latAt = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;

/** One map tile of heights above the lot's own level, packed into colours the way Terrarium tiles are: 1/256 m steps from -32,768 m. */
export function heightPixels(ground: Ground, z: number, x: number, y: number): Uint8ClampedArray<ArrayBuffer> {
  const pixels = new Uint8ClampedArray(TILE_PX * TILE_PX * 4);
  const lngs = Array.from({ length: TILE_PX }, (_, i) => lngAt(x + (i + 0.5) / TILE_PX, z));
  for (let j = 0, k = 0; j < TILE_PX; j++) {
    const lat = latAt(y + (j + 0.5) / TILE_PX, z);
    for (let i = 0; i < TILE_PX; i++, k += 4) {
      const units = Math.round((ground.at([lngs[i], lat]) - ground.datumM + 32768) * 256);
      pixels[k] = units >> 16;
      pixels[k + 1] = (units >> 8) & 255;
      pixels[k + 2] = units & 255;
      pixels[k + 3] = 255;
    }
  }
  return pixels;
}

/** Handles and labels keep their place on screen by following the map as it moves. New heights shift the ground under them without a move, so this makes one. */
function followHeights(map: MapLibreMap, source: string): () => void {
  let fresh = false;
  const onData = (e: MapSourceDataEvent) => {
    if (e.sourceId === source && e.tile) fresh = true;
  };
  const onRender = () => {
    if (!fresh || map.isMoving()) return;
    fresh = false;
    map.jumpTo({ center: map.getCenter() });
  };
  map.on('sourcedata', onData);
  map.on('render', onRender);
  return () => {
    map.off('sourcedata', onData);
    map.off('render', onRender);
  };
}

let registered = false;
function register(): void {
  if (registered) return;
  registered = true;
  addProtocol(PROTOCOL, async ({ url }) => {
    const [id, z, x, y] = url.slice(PROTOCOL.length + 3).split('/');
    const ground = grounds.get(id);
    if (!ground) throw new Error('This ground is no longer shown');
    // The colours are numbers, so nothing may adjust them on the way.
    return { data: await createImageBitmap(new ImageData(heightPixels(ground, Number(z), Number(x), Number(y)), TILE_PX, TILE_PX), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }) };
  });
}

/** Shapes the map's ground, or flattens it again with null. Everything drawn flat on the map drapes over it. */
export function showGround(map: MapLibreMap, ground: Ground | null): void {
  const before = shown.get(map);
  if ((before?.ground ?? null) === ground) return;
  if (before) {
    shown.delete(map);
    before.stop();
    map.setTerrain(null);
    map.removeSource(before.source);
    grounds.delete(before.source);
  }
  if (!ground) return;
  register();
  const source = `ground-${++made}`;
  grounds.set(source, ground);
  map.addSource(source, { type: 'raster-dem', tiles: [`${PROTOCOL}://${source}/{z}/{x}/{y}`], tileSize: TILE_PX, minzoom: SHALLOWEST_ZOOM, maxzoom: DEEPEST_ZOOM, encoding: 'terrarium' });
  map.setTerrain({ source });
  // Each run of flat layers is draped over the ground in one go, so dots and labels between them cost a whole extra pass.
  for (const id of MARKS) if (map.getLayer(id) && map.getLayer(VERTEX_LAYER)) map.moveLayer(id, VERTEX_LAYER);
  shown.set(map, { ground, source, stop: followHeights(map, source) });
}

/** The contours the ground is made from, under everything else about the site. */
export function setGroundContours(map: MapLibreMap, ground: Ground | null, beforeId: string): void {
  const data = { type: 'FeatureCollection' as const, features: (ground?.contours ?? []).map((c) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: c.line } })) };
  const source = map.getSource(CONTOUR_SOURCE) as GeoJSONSource | undefined;
  if (source) {
    source.setData(data);
    return;
  }
  if (!ground) return;
  map.addSource(CONTOUR_SOURCE, { ...DRAPED, data });
  map.addLayer(
    { id: CONTOUR_LAYER, type: 'line', source: CONTOUR_SOURCE, paint: { 'line-color': SITE_COLOURS.contour, 'line-width': SITE_STYLE.farContourWidth, 'line-opacity': SITE_STYLE.farContourOpacity } },
    map.getLayer(beforeId) ? beforeId : undefined,
  );
}
