import type { ParcelFeature } from '../geo';
import { tileBounds, type Tile } from '../tiles';
import { VicmapError, arcgisQuery } from './arcgis';

const PARCEL_LAYER = 'Vicmap_Property/FeatureServer/0';
const PAGE_SIZE = 2000;
const MAX_PAGES = 3;

interface ParcelPage {
  features: ParcelFeature[];
  properties?: { exceededTransferLimit?: boolean };
  exceededTransferLimit?: boolean;
}

export async function fetchParcelTile(tile: Tile, signal: AbortSignal): Promise<ParcelFeature[]> {
  const [w, s, e, n] = tileBounds(tile);
  const all: ParcelFeature[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = await arcgisQuery<ParcelPage>(
      PARCEL_LAYER,
      {
        where: '1=1',
        geometry: `${w},${s},${e},${n}`,
        geometryType: 'esriGeometryEnvelope',
        inSR: 4326,
        outSR: 4326,
        spatialRel: 'esriSpatialRelIntersects',
        outFields: 'prop_pfi,prop_status',
        orderByFields: 'OBJECTID',
        resultOffset: page * PAGE_SIZE,
        resultRecordCount: PAGE_SIZE,
        f: 'geojson',
      },
      signal,
    );
    all.push(...body.features);
    const more = body.exceededTransferLimit ?? body.properties?.exceededTransferLimit;
    if (!more) return all;
  }
  throw new VicmapError(`Tile ${tile.z}/${tile.x}/${tile.y} has more than ${PAGE_SIZE * MAX_PAGES} parcels`);
}
