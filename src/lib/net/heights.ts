import { heightTilesAround, unpackBuildings, type HeightIndex, type PackedPiece } from '../heightTiles';
import type { PolygonGeometry } from '../geo';
import { MAX_RADIUS_M, type MappedBuilding } from '../surroundings';

const FOLDER = `${import.meta.env.BASE_URL}heights/`;

async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(FOLDER + path, { signal });
  if (!response.ok) throw new Error(`Building heights ${path}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

export interface SurveyedBuildings {
  /** Tiles where these take the place of the basemap's buildings. */
  tiles: Set<string>;
  buildings: MappedBuilding[];
}

/** The council surveys' buildings around a lot, from Parti's own files. Asks for no tiles where no survey reaches. */
export async function fetchSurveyed(lot: PolygonGeometry, signal: AbortSignal): Promise<SurveyedBuildings> {
  const index = await read<HeightIndex>('index.json', signal);
  const covered = new Set(index.tiles);
  const tiles = heightTilesAround(lot, MAX_RADIUS_M).filter((t) => covered.has(t));
  const packed = await Promise.all(tiles.map((t) => read<PackedPiece[]>(`${t.replace('/', '_')}.json`, signal)));
  return { tiles: new Set(tiles), buildings: tiles.flatMap((t, i) => unpackBuildings(t, packed[i], index.surveys)) };
}
