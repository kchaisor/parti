import { geometryBounds, type PolygonGeometry, type Position } from '../geo';
import type { SpotHeight, Survey } from '../ground';
import type { Contour } from '../site';
import { localProjector } from '../sketch/projection';
import { VicmapError, arcgisQuery } from './arcgis';

const SPOT_LAYER = 'Vicmap_Elevation_METRO_1_to_5_metre/FeatureServer/0';
const CONTOUR_LAYER = 'Vicmap_Elevation_METRO_1_to_5_metre/FeatureServer/1';
/** Past the furthest surrounding buildings. */
const REACH_M = 600;
const MAX_PAGES = 8;
/** About 0.3 m, well inside what the contours are good for, and it halves the download. */
const SIMPLIFY_DEG = 0.000003;

type Geometry = { type: 'Point'; coordinates: Position } | { type: 'LineString'; coordinates: Position[] } | { type: 'MultiLineString'; coordinates: Position[][] };
interface Feature {
  properties: { altitude: number | null };
  geometry: Geometry | null;
}
interface Page {
  features: Feature[];
  properties?: { exceededTransferLimit?: boolean };
  exceededTransferLimit?: boolean;
}

async function everyPage(layer: string, box: number[], signal: AbortSignal): Promise<Feature[]> {
  const found: Feature[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { features, properties, exceededTransferLimit } = await arcgisQuery<Page>(
      layer,
      {
        where: '1=1',
        geometry: box.join(),
        geometryType: 'esriGeometryEnvelope',
        inSR: 4326,
        outSR: 4326,
        spatialRel: 'esriSpatialRelIntersects',
        outFields: 'altitude',
        orderByFields: 'OBJECTID',
        resultOffset: found.length,
        geometryPrecision: 6,
        maxAllowableOffset: SIMPLIFY_DEG,
        f: 'geojson',
      },
      signal,
    );
    found.push(...features);
    if (!(exceededTransferLimit ?? properties?.exceededTransferLimit)) return found;
  }
  throw new VicmapError('Too many contours here to load');
}

/** Vicmap's finest contours and spot heights around a lot. Both are empty where Vicmap has none. */
export async function fetchSurvey(lot: PolygonGeometry, signal: AbortSignal): Promise<Survey> {
  const [w, s, e, n] = geometryBounds(lot);
  const centre: Position = [(w + e) / 2, (s + n) / 2];
  const { project, unproject } = localProjector(centre);
  const reachM = REACH_M + Math.max(...project([e, n]));
  const box = [...unproject([-reachM, -reachM]), ...unproject([reachM, reachM])];
  const [lines, points] = await Promise.all([everyPage(CONTOUR_LAYER, box, signal), everyPage(SPOT_LAYER, box, signal)]);
  const contours = lines.flatMap(({ geometry: g, properties: { altitude } }): Contour[] => {
    if (typeof altitude !== 'number') return [];
    const parts = g?.type === 'LineString' ? [g.coordinates] : g?.type === 'MultiLineString' ? g.coordinates : [];
    return parts.map((line) => ({ altitudeM: altitude, line }));
  });
  const spots = points.flatMap(({ geometry: g, properties: { altitude } }): SpotHeight[] => (g?.type === 'Point' && typeof altitude === 'number' ? [{ at: g.coordinates, altitudeM: altitude }] : []));
  return { contours, spots, centre, reachM };
}
