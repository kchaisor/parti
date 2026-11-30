import { overlayCode, uniqueSorted, zoneCode, type PlanningAttributes } from '../planningCodes';
import { arcgisQuery } from './arcgis';

const ZONE_LAYER = 'Vicmap_Planning/FeatureServer/3';
const OVERLAY_LAYER = 'Vicmap_Planning/FeatureServer/2';

export interface PlanningCodes {
  zones: string[];
  overlays: string[];
}

interface AttributeRows {
  features: { attributes: PlanningAttributes }[];
}

const pointQuery = (lng: number, lat: number) => ({
  where: '1=1',
  geometry: `${lng},${lat}`,
  geometryType: 'esriGeometryPoint',
  inSR: 4326,
  spatialRel: 'esriSpatialRelIntersects',
  outFields: 'scheme_code,zone_code,zone_description',
  returnGeometry: 'false',
  f: 'json',
});

export async function lookupPlanning(lng: number, lat: number, signal: AbortSignal): Promise<PlanningCodes> {
  const [zones, overlays] = await Promise.all([
    arcgisQuery<AttributeRows>(ZONE_LAYER, pointQuery(lng, lat), signal),
    arcgisQuery<AttributeRows>(OVERLAY_LAYER, pointQuery(lng, lat), signal),
  ]);
  return {
    zones: uniqueSorted(zones.features.map((f) => zoneCode(f.attributes))),
    overlays: uniqueSorted(overlays.features.map((f) => overlayCode(f.attributes))),
  };
}
