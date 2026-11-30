import type { Bounds } from './geo';

export const PARCEL_TILE_ZOOM = 17;
export const PARCEL_MIN_ZOOM = 16;
export const MAX_TILES_PER_VIEW = 12;

export interface Tile {
  z: number;
  x: number;
  y: number;
}

export const tileKey = (t: Tile): string => `${t.z}/${t.x}/${t.y}`;

function lonToX(lon: number, z: number): number {
  return Math.floor(((lon + 180) / 360) * 2 ** z);
}

function latToY(lat: number, z: number): number {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
}

export function tilesForBounds([w, s, e, n]: Bounds, z = PARCEL_TILE_ZOOM): Tile[] {
  const x0 = lonToX(w, z);
  const x1 = lonToX(e, z);
  const y0 = latToY(n, z);
  const y1 = latToY(s, z);
  const tiles: Tile[] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) tiles.push({ z, x, y });
  return tiles;
}

export function tileBounds({ z, x, y }: Tile): Bounds {
  const lon = (px: number) => (px / 2 ** z) * 360 - 180;
  const lat = (py: number) => {
    const n = Math.PI - (2 * Math.PI * py) / 2 ** z;
    return (180 / Math.PI) * Math.atan(Math.sinh(n));
  };
  return [lon(x), lat(y + 1), lon(x + 1), lat(y)];
}
