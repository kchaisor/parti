import type { Bounds, Position } from '../geo';
import type { AddressPoint, Contour, Loaded, Road, SiteData, Tree } from '../site';
import { VicmapError, arcgisQuery } from './arcgis';

const ADDRESS_LAYER = 'Vicmap_Address/FeatureServer/0';
const ROAD_LAYER = 'Vicmap_Transport/FeatureServer/1';
const EASEMENT_LAYER = 'Vicmap_Property_Easements_and_Road_Casements/FeatureServer/0';
const ROAD_CASEMENT_LAYER = 'Vicmap_Property_Easements_and_Road_Casements/FeatureServer/1';
const TREE_LAYER = 'Vicmap_Vegetation_Tree_Urban/FeatureServer/0';
const CONTOUR_LAYER = 'Vicmap_Elevation_METRO_1_to_5_metre/FeatureServer/1';
/** Far enough out to reach the middle of a wide road, and to have a contour on either side of a gently sloping lot. */
const MARGIN_DEG = 0.0006;

type Attributes = Record<string, string | number | null>;
type Geometry =
  | { type: 'Point'; coordinates: Position }
  | { type: 'LineString'; coordinates: Position[] }
  | { type: 'MultiLineString' | 'Polygon'; coordinates: Position[][] }
  | { type: 'MultiPolygon'; coordinates: Position[][][] };
interface Feature {
  properties: Attributes;
  geometry: Geometry | null;
}
interface Page {
  features: Feature[];
  properties?: { exceededTransferLimit?: boolean };
  exceededTransferLimit?: boolean;
}

async function around([w, s, e, n]: Bounds, layer: string, outFields: string, signal: AbortSignal): Promise<Feature[]> {
  const page = await arcgisQuery<Page>(
    layer,
    {
      where: '1=1',
      geometry: `${w - MARGIN_DEG},${s - MARGIN_DEG},${e + MARGIN_DEG},${n + MARGIN_DEG}`,
      geometryType: 'esriGeometryEnvelope',
      inSR: 4326,
      outSR: 4326,
      spatialRel: 'esriSpatialRelIntersects',
      outFields,
      f: 'geojson',
    },
    signal,
  );
  if (page.exceededTransferLimit ?? page.properties?.exceededTransferLimit) throw new VicmapError('Too much here to load at once');
  return page.features;
}

const linesOf = (g: Geometry | null): Position[][] => (g?.type === 'LineString' ? [g.coordinates] : g?.type === 'MultiLineString' ? g.coordinates : []);
const polygonsOf = (g: Geometry | null): Position[][][] => (g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : []);

/** Vicmap also writes a right of way as R O W Y. */
const UNNAMED = /^(unnamed|r ?o ?w( ?y)?)$/i;

function roadName(p: Attributes): string | null {
  const name = String(p.ezi_road_name_label ?? '').trim();
  return name && !UNNAMED.test(name) ? name : null;
}

/** Paths and rail trails are other types. Nobody drives into a lot from a freeway. */
const isRoad = (p: Attributes) => p.feature_type_code === 'road' && !/\b(freeway|tollway|ramp)\b/i.test(String(p.ezi_road_name_label ?? ''));

const roadsFrom = (f: Feature): Road[] => (isRoad(f.properties) ? linesOf(f.geometry).map((line) => ({ name: roadName(f.properties), line })) : []);

const addressesFrom = ({ properties: p, geometry }: Feature): AddressPoint[] => (geometry?.type === 'Point' ? [{ at: geometry.coordinates, label: String(p.ezi_address ?? '').toUpperCase() }] : []);

function treesFrom({ properties: p, geometry }: Feature): Tree[] {
  if (geometry?.type !== 'Point' || typeof p.canopy_radius_m !== 'number' || typeof p.height_m !== 'number') return [];
  const year = /^\d{4}/.exec(String(p.source_begin_date ?? ''))?.[0] ?? null;
  return [{ at: geometry.coordinates, canopyRadiusM: p.canopy_radius_m, heightM: p.height_m, year }];
}

function contoursFrom({ properties: p, geometry }: Feature): Contour[] {
  const altitudeM = p.altitude;
  return typeof altitudeM === 'number' ? linesOf(geometry).map((line) => ({ altitudeM, line })) : [];
}

/** Each layer loads on its own, so one that fails is reported without losing the rest. */
export async function lookupSite(lot: Bounds, signal: AbortSignal): Promise<SiteData> {
  const load = async <T>(layer: string, fields: string, read: (f: Feature) => T[]): Promise<Loaded<T>> => {
    try {
      return { state: 'ok', items: (await around(lot, layer, fields, signal)).flatMap(read) };
    } catch (error) {
      return { state: 'failed', message: error instanceof Error ? error.message : String(error) };
    }
  };
  const [roads, reserves, addresses, trees, easements, contours] = await Promise.all([
    load(ROAD_LAYER, 'ezi_road_name_label,feature_type_code', roadsFrom),
    load(ROAD_CASEMENT_LAYER, 'pfi', (f) => polygonsOf(f.geometry)),
    load(ADDRESS_LAYER, 'ezi_address', addressesFrom),
    load(TREE_LAYER, 'canopy_radius_m,height_m,source_begin_date', treesFrom),
    load(EASEMENT_LAYER, 'pfi', (f) => linesOf(f.geometry)),
    load(CONTOUR_LAYER, 'altitude', contoursFrom),
  ]);
  return { roads, reserves, addresses, trees, easements, contours };
}
