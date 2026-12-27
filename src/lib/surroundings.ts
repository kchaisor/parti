import { geometryBounds, type Bounds, type PolygonGeometry, type Position } from './geo';
import { localProjector, type Metres } from './sketch/projection';
import { lotAreaM2, outsideOf, sharedM2 } from './sketch/shadow';

export const MAX_RADIUS_M = 500;
export const RADIUS_STEP_M = 10;
export const USUAL_RADIUS_M = 150;
/** What the basemap gives a building when OpenStreetMap has no height or storeys for it. */
export const STAND_IN_HEIGHT_M = 5;

/** Less of a building than this past the lot's edge is taken as a mapping error, not as a neighbour. */
const LEAST_LEFT_M2 = 20;
const LEAST_LEFT_SHARE = 0.15;

/** A building as the basemap tiles hold it. */
export interface MappedBuilding {
  geometry: PolygonGeometry;
  properties: Record<string, unknown>;
}
export interface NearBuilding {
  type: 'Feature';
  geometry: PolygonGeometry;
  /**
   * `away` is metres from the lot. `known` is false when the height is only a stand-in. `survey` names who measured it.
   * `building` is shared by the pieces of one building, where it comes in pieces.
   */
  properties: { base: number; height: number; known: boolean; away: number; survey?: string; building?: string };
}

const ringsOf = (g: PolygonGeometry) => (g.type === 'Polygon' ? (g.coordinates as number[][][]) : (g.coordinates as number[][][][]).flat());

function toSegment([px, py]: Metres, [ax, ay]: Metres, [bx, by]: Metres): number {
  const [dx, dy] = [bx - ax, by - ay];
  const along = dx || dy ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(px - ax - along * dx, py - ay - along * dy);
}

const fromTo = (points: Metres[][], rings: Metres[][]) => {
  let least = Infinity;
  for (const p of points.flat()) for (const ring of rings) for (let i = 1; i < ring.length; i++) least = Math.min(least, toSegment(p, ring[i - 1], ring[i]));
  return least;
};

const gapBetween = (a: Bounds, b: Bounds): Metres => [Math.max(0, a[0] - b[2], b[0] - a[2]), Math.max(0, a[1] - b[3], b[1] - a[3])];

/**
 * Places buildings around one lot. The answer is null for one that is out of reach or stands on the lot itself, which
 * makes way for the design. The tiles join buildings that touch, so a row that runs across the lot loses only that part.
 */
export function aroundLot(lot: PolygonGeometry): (building: MappedBuilding) => NearBuilding | null {
  const bounds = geometryBounds(lot);
  const middle: Position = [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2];
  const { project } = localProjector(middle);
  const inMetres = (g: PolygonGeometry) => ringsOf(g).map((ring) => ring.map((c) => project([c[0], c[1]])));
  const lotRings = inMetres(lot);
  return ({ geometry, properties: p }) => {
    const [dx, dy] = gapBetween(bounds, geometryBounds(geometry));
    const [x, y] = project([middle[0] + dx, middle[1] + dy]);
    if (Math.hypot(x, y) > MAX_RADIUS_M) return null;
    const shared = dx || dy ? 0 : sharedM2(lot, geometry);
    const wholeM2 = shared > 0 ? lotAreaM2(geometry) : 0;
    if (shared > 0 && wholeM2 - shared < Math.max(LEAST_LEFT_M2, wholeM2 * LEAST_LEFT_SHARE)) return null;
    const rings = inMetres(geometry);
    const away = shared > 0 ? 0 : Math.min(fromTo(rings, lotRings), fromTo(lotRings, rings));
    if (away > MAX_RADIUS_M) return null;
    const mapped = typeof p.render_height === 'number' ? p.render_height : STAND_IN_HEIGHT_M;
    return {
      type: 'Feature',
      geometry: shared > 0 ? { type: 'MultiPolygon', coordinates: outsideOf(geometry, lot).map((ring) => [[...ring, ring[0]]]) } : geometry,
      properties: { base: typeof p.render_min_height === 'number' ? p.render_min_height : 0, height: mapped, known: typeof p.known === 'boolean' ? p.known : mapped !== STAND_IN_HEIGHT_M, away, ...(typeof p.survey === 'string' && { survey: p.survey }), ...(typeof p.building === 'string' && { building: p.building }) },
    };
  };
}

/** The tiles also gather buildings of one height into a single shape, however far apart they stand. */
export function separateBuildings({ geometry, properties }: MappedBuilding): MappedBuilding[] {
  if (geometry.type === 'Polygon') return [{ geometry, properties }];
  return (geometry.coordinates as number[][][][]).map((coordinates) => ({ geometry: { type: 'Polygon', coordinates }, properties }));
}

/** The same building comes back each time the tiles are read. */
export function buildingKey({ geometry, properties }: MappedBuilding): string {
  const [ring] = ringsOf(geometry);
  return [ring[0], ring[ring.length >> 1], ring.length, properties.render_height, properties.render_min_height].join();
}

export interface HeightCount {
  shown: number;
  /** How many have no height on record. */
  unknown: number;
  /** Who measured the heights, and how many each. */
  surveys: { name: string; count: number }[];
}

/** Counts whole buildings: the pieces of one count once. */
export function countHeights(buildings: NearBuilding[]): HeightCount {
  const whole = new Map<unknown, NearBuilding['properties']>();
  for (const b of buildings) whole.set(b.properties.building ?? b, b.properties);
  const surveys = new Map<string, number>();
  for (const { survey } of whole.values()) if (survey) surveys.set(survey, (surveys.get(survey) ?? 0) + 1);
  return { shown: whole.size, unknown: [...whole.values()].filter((p) => !p.known).length, surveys: [...surveys].map(([name, count]) => ({ name, count })) };
}
