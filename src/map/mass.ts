import type { ExpressionSpecification, GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { storeyBlocks, topStoreyTone, validFloorHeight, validStoreys } from '../lib/sketch/mass';
import { topOf, usualHeight, type FloorHeights } from '../lib/sketch/floors';
import type { FloorPlan } from '../lib/sketch/apartments';
import { wallsIn } from '../lib/sketch/openings';
import { comingThrough } from '../lib/sketch/roofCuts';
import type { RoofPoint, RoofShape } from '../lib/sketch/roofs';
import type { Tier } from '../lib/sketch/stepBacks';
import { HOME_COLOURS, MASS_COLOURS, MASS_SELECTED_COLOURS, MASS_STYLE, PLAN_COLOURS, PREMISES_COLOURS, ROOF_COLOUR } from '../theme';
import { addRoofLayer, setRoofs, type Point3, type RoofDrawing, type RoofLine } from './roofLayer';

export const MASS_SOURCE = 'mass';
export const MASS_LAYER = 'mass-extrusion';
export const MASS_PLAN_SOURCE = 'mass-plan';
export const MASS_PLAN_LAYER = 'mass-plan-fill';

export const MASS_COLOUR: ExpressionSpecification = [
  'case',
  ['has', 'colour'],
  ['get', 'colour'],
  ['==', ['get', 'selected'], true],
  ['case', ['==', ['get', 'tone'], 1], MASS_SELECTED_COLOURS.toneB, MASS_SELECTED_COLOURS.toneA],
  ['==', ['get', 'tone'], 1],
  MASS_COLOURS.toneB,
  MASS_COLOURS.toneA,
];

interface MassFeature {
  type: 'Feature';
  properties: { base: number; height: number; tone: 0 | 1 };
  geometry: { type: 'Polygon'; coordinates: Position[][] };
}
interface MassCollection {
  type: 'FeatureCollection';
  features: MassFeature[];
}

export function massCollection(rings: Position[][] | null, storeys: number, heights: FloorHeights, from = 1): MassCollection {
  const blocks = storeyBlocks(storeys, heights, undefined, from);
  const features = (rings ?? []).flatMap((ring) =>
    blocks.map((block): MassFeature => ({
      type: 'Feature',
      properties: { ...block },
      geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] },
    })),
  );
  return { type: 'FeatureCollection', features };
}

interface PlanFeature {
  type: 'Feature';
  properties: { tone: 0 | 1 };
  geometry: { type: 'Polygon'; coordinates: Position[][] };
}

export function massPlanCollection(rings: Position[][] | null, storeys: number, heights: FloorHeights): { type: 'FeatureCollection'; features: PlanFeature[] } {
  const features = !validStoreys(storeys) || !validFloorHeight(usualHeight(heights))
    ? []
    : (rings ?? []).map((ring): PlanFeature => ({
        type: 'Feature',
        properties: { tone: topStoreyTone(storeys) },
        geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] },
      }));
  return { type: 'FeatureCollection', features };
}

export const isPlanPitch = (pitchDeg: number) => pitchDeg < MASS_STYLE.planPitchDeg;

interface MassViewMap {
  getPitch(): number;
  getLayer(id: string): unknown;
  setLayoutProperty(id: string, name: string, value: unknown): unknown;
  on(type: 'pitch', fn: () => void): unknown;
  off(type: 'pitch', fn: () => void): unknown;
}

export function syncMassView(map: MassViewMap): void {
  const plan = isPlanPitch(map.getPitch());
  if (map.getLayer(MASS_LAYER)) map.setLayoutProperty(MASS_LAYER, 'visibility', plan ? 'none' : 'visible');
  if (map.getLayer(MASS_PLAN_LAYER)) map.setLayoutProperty(MASS_PLAN_LAYER, 'visibility', plan ? 'visible' : 'none');
}

export function attachMassView(map: MassViewMap): () => void {
  const sync = () => syncMassView(map);
  sync();
  map.on('pitch', sync);
  return () => map.off('pitch', sync);
}

/** Looking straight down shows the plan instead of the roofs. */
const roofsHidden = (map: MapLibreMap) => () => isPlanPitch(map.getPitch());

export function addMassLayers(map: MapLibreMap, planBeforeId?: string): void {
  if (!map.getSource(MASS_SOURCE)) map.addSource(MASS_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  if (!map.getSource(MASS_PLAN_SOURCE)) map.addSource(MASS_PLAN_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  if (!map.getLayer(MASS_PLAN_LAYER)) {
    map.addLayer(
      {
        id: MASS_PLAN_LAYER,
        type: 'fill',
        source: MASS_PLAN_SOURCE,
        layout: { visibility: 'none' },
        paint: { 'fill-color': MASS_COLOUR, 'fill-opacity': MASS_STYLE.planFillOpacity, 'fill-antialias': false },
      },
      planBeforeId && map.getLayer(planBeforeId) ? planBeforeId : undefined,
    );
  }
  if (map.getLayer(MASS_LAYER)) return;
  map.addLayer({
    id: MASS_LAYER,
    type: 'fill-extrusion',
    source: MASS_SOURCE,
    paint: {
      'fill-extrusion-color': MASS_COLOUR,
      'fill-extrusion-height': ['get', 'height'],
      'fill-extrusion-base': ['get', 'base'],
      'fill-extrusion-opacity': MASS_STYLE.opacity,
      'fill-extrusion-vertical-gradient': MASS_STYLE.verticalGradient,
    },
  });
  addRoofLayer(map, roofsHidden(map));
  // A tablet can take the graphics away from a page left in the background. MapLibre then brings back every layer but this one.
  map.on?.('webglcontextrestored', () => {
    const add = () => addRoofLayer(map, roofsHidden(map), map.getLayersOrder()[map.getLayersOrder().indexOf(MASS_LAYER) + 1]);
    if (map.getLayer(MASS_LAYER)) add();
    else map.once('style.load', add);
  });
}

/** One tier of the building: its footprint pieces and the floors it has. */
export interface MassPart {
  rings: Position[][];
  /** The block it belongs to. */
  path?: string;
  storeys: number;
  /** The lowest floor drawn. Left out, the ground floor. */
  from?: number;
  selected?: boolean;
  /** Left out, the roof is flat. */
  roof?: RoofShape;
}

function joinParts<F extends { properties: object }>(parts: MassPart[], collect: (part: MassPart) => { features: F[] }) {
  const features = parts.flatMap((part) => collect(part).features.map((f) => (part.selected ? { ...f, properties: { ...f.properties, selected: true } } : f)));
  return { type: 'FeatureCollection' as const, features };
}

export const massParts = (parts: MassPart[], heights: FloorHeights) => joinParts(parts, (p) => massCollection(p.rings, p.storeys, heights, p.from));
export const massPlanParts = (parts: MassPart[], heights: FloorHeights) => joinParts(parts, (p) => massPlanCollection(p.rings, p.storeys, heights));

export interface MassBuilding {
  parts: MassPart[];
  heights: FloorHeights;
  /** Drawn as its apartments when it has them. */
  homes?: FloorPlan[] | null;
  /** Stairs and lifts standing above the roof. */
  heads?: Tier[];
  /** Stays at full height while a new building rises. */
  still?: boolean;
  /** Roofs are drawn flat and without edges, for the split tool and a building still being drawn. */
  bare?: boolean;
}

/** Only thick enough to cover the rooms below. It is drawn on top and not counted in any height. */
const ROOF_SKIN_M = 0.1;
const EDGE_PX = 1.25;
const PICKED_PX = 3;

/** A flat roof over every tier without a sloped one, and the stairs and lifts that rise through one. */
export function roofCollection(parts: MassPart[], heights: FloorHeights, heads: Tier[] = []): { type: 'FeatureCollection'; features: RoomFeature[] } {
  const box = (ring: Position[], colour: string, base: number, height: number): RoomFeature => ({ type: 'Feature', properties: { colour, base, height }, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] } });
  return {
    type: 'FeatureCollection',
    features: [
      ...parts.flatMap((p) => (p.roof ? [] : p.rings).map((ring) => box(ring, p.selected ? MASS_SELECTED_COLOURS.toneA : ROOF_COLOUR, topOf(heights, p.storeys), topOf(heights, p.storeys) + ROOF_SKIN_M))),
      ...heads.filter((h) => !roofUnder(parts, h)).map((h) => box(h.ring, PLAN_COLOURS.core[0], topOf(heights, h.from - 1), topOf(heights, h.storeys))),
    ],
  };
}

/** The sloped roof a stair or lift comes up through, if it isn't a flat one. */
const roofUnder = (parts: MassPart[], head: Tier) => parts.find((p) => p.roof && p.path === head.path && p.storeys === head.from - 1)?.roof;

/** The sloped roofs, and the edges of every roof, stair and lift. */
export function roofDrawing({ parts, heights, heads = [], still }: MassBuilding): RoofDrawing {
  const tall = Math.max(0, ...parts.flatMap((p) => (p.selected ? [p.storeys] : [])));
  const sides = (ring: Position[], z: number, colour: string, widthPx: number) => wallsIn(ring).map(([at, to]): RoofLine => ({ ends: [{ at, z }, { at: to, z }], colour, widthPx, still }));
  const drawn = parts.map(({ rings, storeys, selected, roof }): RoofDrawing => {
    const top = topOf(heights, storeys);
    const up = (p: { at: Position; up: number }): Point3 => ({ at: p.at, z: top + p.up });
    const picked = selected && storeys === tall ? rings.flatMap((ring) => sides(ring, top + ROOF_SKIN_M, PLAN_COLOURS.selected, PICKED_PX)) : [];
    if (!roof) return { faces: [], lines: [...rings.flatMap((ring) => sides(ring, top + ROOF_SKIN_M, PLAN_COLOURS.line, EDGE_PX)), ...picked] };
    const face = (colour: string) => (points: { at: Position; up: number }[]) => ({ points: points.map(up), colour, still });
    return {
      faces: [...roof.faces.map(face(selected ? MASS_SELECTED_COLOURS.toneA : ROOF_COLOUR)), ...roof.walls.map(face(MASS_COLOURS.toneA))],
      lines: [...roof.lines.map(([a, b]): RoofLine => ({ ends: [up(a), up(b)], colour: PLAN_COLOURS.line, widthPx: EDGE_PX, still })), ...picked],
    };
  });
  const cores = heads.map((h): RoofDrawing => {
    const roof = roofUnder(parts, h);
    if (!roof) return { faces: [], lines: sides(h.ring, topOf(heights, h.storeys), PLAN_COLOURS.line, EDGE_PX) };
    const floor = topOf(heights, h.from - 1);
    const up = (p: RoofPoint): Point3 => ({ at: p.at, z: floor + p.up });
    const { lids, walls } = comingThrough(roof, h.ring, topOf(heights, h.storeys) - floor);
    return {
      faces: [...lids, ...walls].map((f) => ({ points: f.map(up), colour: PLAN_COLOURS.core[0], still })),
      lines: walls.map(([, , a, b]) => ({ ends: [up(a), up(b)], colour: PLAN_COLOURS.line, widthPx: EDGE_PX, still })),
    };
  });
  const all = [...drawn, ...cores];
  return { faces: all.flatMap((d) => d.faces), lines: all.flatMap((d) => d.lines) };
}

/** Everything standing on the lot. Buildings made of apartments are cut off above `top` floors, and show their top floor when `roof` is off. */
export function setMassData(map: MapLibreMap, buildings: MassBuilding[], top = Infinity, roof = true): void {
  const collect = (plain: (parts: MassPart[], heights: FloorHeights) => { features: { properties: object }[] }, roofs: boolean) => ({
    type: 'FeatureCollection',
    features: buildings.flatMap(({ parts: given, heights, homes, heads, still, bare }) => {
      const parts = bare ? given.map(({ roof: _roof, ...p }) => p) : given;
      const built = homes ? apartmentCollection(homes, heights, top) : plain(parts, heights);
      const features = [...built.features, ...(roofs && (roof || !homes) ? roofCollection(parts, heights, heads).features : [])];
      return still ? features.map((f) => ({ ...f, properties: { ...f.properties, still: true } })) : features;
    }),
  }) as Parameters<GeoJSONSource['setData']>[0];
  (map.getSource(MASS_SOURCE) as GeoJSONSource | undefined)?.setData(collect(massParts, true));
  (map.getSource(MASS_PLAN_SOURCE) as GeoJSONSource | undefined)?.setData(collect(massPlanParts, false));
  const roofs = buildings.filter((b) => (roof || !b.homes) && !b.bare).map(roofDrawing);
  setRoofs(map, { faces: roofs.flatMap((r) => r.faces), lines: roofs.flatMap((r) => r.lines) });
}

interface RoomFeature {
  type: 'Feature';
  properties: { colour: string; base: number; height: number };
  geometry: { type: 'Polygon'; coordinates: Position[][] };
}

/** The building made of its apartments, corridors and cores, up to `top` floors. Lower floors come first, so the top one shows in plan. */
export function apartmentCollection(floors: FloorPlan[], heights: FloorHeights, top: number): { type: 'FeatureCollection'; features: RoomFeature[] } {
  const features: RoomFeature[] = [];
  for (const plan of floors) {
    for (let n = plan.from; n <= Math.min(plan.to, top); n++) {
      const add = (ring: Position[], tints: readonly string[], i = 0) =>
        features.push({ type: 'Feature', properties: { colour: tints[(n + i) % 2], base: topOf(heights, n - 1), height: topOf(heights, n) }, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] } });
      plan.spare.forEach((s) => add(s.ring, s.storage ? PLAN_COLOURS.storage : PLAN_COLOURS.spare));
      plan.corridors.forEach((ring) => add(ring, PLAN_COLOURS.corridor));
      plan.lobbies.forEach((ring) => add(ring, PLAN_COLOURS.corridor));
      plan.homes.forEach((h, i) => add(h.ring, HOME_COLOURS[h.kind], i));
      // One tint up its whole height, so a two-storey home reads as one.
      plan.premises.forEach((p, i) => add(p.ring, PREMISES_COLOURS[p.kind], p.floors > 1 ? i + n : i));
      plan.cores.forEach((c) => add(c.ring, PLAN_COLOURS.core));
    }
  }
  return { type: 'FeatureCollection', features };
}
