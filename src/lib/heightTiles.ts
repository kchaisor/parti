import { geometryBounds, type PolygonGeometry, type Position } from './geo';
import type { MappedBuilding } from './surroundings';

/** Survey buildings are kept in map tiles of this zoom, about 240 m wide in Melbourne. */
export const HEIGHT_ZOOM = 17;
/** Corners are whole steps across the tile, about 6 cm each. */
const STEPS = 4096;
const M_PER_DEG_LAT = 111_195;

export interface HeightSurvey {
  /** Short enough for the card, such as "City of Yarra 2015". */
  name: string;
}
export interface HeightIndex {
  surveys: HeightSurvey[];
  /** Every tile the surveys cover, as "x/y". */
  tiles: string[];
}
/**
 * One piece of a building: a number the pieces of one building share, then top and base in decimetres above the ground, the
 * survey's place in the index (-1 when the height is not surveyed, and then a top of 0 means no height at all). Then the
 * rings, each as x and y in turn: the first corner, then the step to each next one.
 */
export type PackedPiece = [building: number, top: number, base: number, survey: number, ...rings: number[][]];

const tileX = (lng: number) => ((lng + 180) / 360) * 2 ** HEIGHT_ZOOM;
const tileY = (lat: number) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** HEIGHT_ZOOM;
};
const lngOf = (x: number) => (x / 2 ** HEIGHT_ZOOM) * 360 - 180;
const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** HEIGHT_ZOOM))) * 180) / Math.PI;

export const heightTileAt = ([lng, lat]: Position) => `${Math.floor(tileX(lng))}/${Math.floor(tileY(lat))}`;

/** The tile a building is kept in, with all its pieces, is the one under the middle of its bounds. */
export function heightTileOf(geometry: PolygonGeometry): string {
  const [w, s, e, n] = geometryBounds(geometry);
  return heightTileAt([(w + e) / 2, (s + n) / 2]);
}

/** Tiles within reach of the lot, plus one more, as a building can stick out of the tile it is kept in. */
export function heightTilesAround(lot: PolygonGeometry, radiusM: number): string[] {
  const [w, s, e, n] = geometryBounds(lot);
  const dLat = radiusM / M_PER_DEG_LAT;
  const dLng = dLat / Math.cos((((s + n) / 2) * Math.PI) / 180);
  const [x0, x1] = [Math.floor(tileX(w - dLng)) - 1, Math.floor(tileX(e + dLng)) + 1];
  const [y0, y1] = [Math.floor(tileY(n + dLat)) - 1, Math.floor(tileY(s - dLat)) + 1];
  const out: string[] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push(`${x}/${y}`);
  return out;
}

export function unpackBuildings(tile: string, packed: PackedPiece[], surveys: HeightSurvey[]): MappedBuilding[] {
  const [tx, ty] = tile.split('/').map(Number);
  return packed.map(([building, top, base, survey, ...rings]) => ({
    geometry: {
      type: 'Polygon',
      coordinates: rings.map((ring) => {
        const out: number[][] = [];
        let [x, y] = [0, 0];
        for (let i = 0; i < ring.length; i += 2) {
          x += ring[i];
          y += ring[i + 1];
          out.push([lngOf(tx + x / STEPS), latOf(ty + y / STEPS)]);
        }
        return [...out, out[0]];
      }),
    },
    properties: { building: `${tile}/${building}`, ...(top > 0 && { render_height: top / 10 }), render_min_height: base / 10, known: top > 0, ...(survey >= 0 && { survey: surveys[survey].name }) },
  }));
}
