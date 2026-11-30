export type Position = [number, number];
export interface PolygonGeometry {
  type: 'Polygon' | 'MultiPolygon';
  coordinates: number[][][] | number[][][][];
}
export interface ParcelFeature {
  type: 'Feature';
  geometry: PolygonGeometry;
  properties: { prop_pfi: string; prop_status?: string };
}
export interface ParcelCollection {
  type: 'FeatureCollection';
  features: ParcelFeature[];
}
export type Bounds = [number, number, number, number];

export function geometryBounds(geometry: PolygonGeometry): Bounds {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  const visit = (c: unknown): void => {
    if (typeof (c as number[])[0] === 'number') {
      const [x, y] = c as number[];
      w = Math.min(w, x);
      e = Math.max(e, x);
      s = Math.min(s, y);
      n = Math.max(n, y);
      return;
    }
    for (const child of c as unknown[]) visit(child);
  };
  visit(geometry.coordinates);
  return [w, s, e, n];
}
