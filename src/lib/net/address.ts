import { addressWhere } from '../addressQuery';
import { arcgisQuery } from './arcgis';

const ADDRESS_LAYER = 'Vicmap_Address/FeatureServer/0';

export interface AddressHit {
  label: string;
  lng: number;
  lat: number;
}

interface AddressPage {
  features: {
    geometry: { coordinates: [number, number] };
    properties: { ezi_address: string };
  }[];
}

export async function searchAddresses(input: string, signal: AbortSignal): Promise<AddressHit[]> {
  const where = addressWhere(input);
  if (!where) return [];
  const body = await arcgisQuery<AddressPage>(
    ADDRESS_LAYER,
    {
      where,
      outFields: 'ezi_address',
      outSR: 4326,
      resultRecordCount: 8,
      f: 'geojson',
    },
    signal,
  );
  return body.features.map((f) => ({
    label: f.properties.ezi_address,
    lng: f.geometry.coordinates[0],
    lat: f.geometry.coordinates[1],
  }));
}
