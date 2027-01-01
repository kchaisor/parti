import type { ExpressionSpecification, GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { storeyBlocks, topStoreyTone, validFloorHeight, validStoreys } from '../lib/sketch/mass';
import { topOf, usualHeight, type FloorHeights } from '../lib/sketch/floors';
import type { FloorPlan } from '../lib/sketch/apartments';
import { wallsIn } from '../lib/sketch/openings';
import { comingThrough } from '../lib/sketch/roofCuts';
import type { RoofPoint, RoofShape } from '../lib/sketch/roofs';
import { signedAreaM, triangulate } from '../lib/sketch/clip';
import { localProjector } from '../lib/sketch/projection';
import type { Tier } from '../lib/sketch/stepBacks';
import { BASE_COLOUR, HOME_COLOURS, MASS_COLOURS, MASS_SELECTED_COLOURS, MASS_STYLE, PLAN_COLOURS, PREMISES_COLOURS, ROOF_COLOUR, WHITE_VIEW_COLOURS } from '../theme';
import { groundOn } from './groundLayer';
import { addRoofLayer, setRoofs, type Point3, type RoofDrawing, type RoofFace, type RoofLine } from './roofLayer';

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

/** Maps showing the white view, where the roof layer draws the whole building so one light falls on all of it. */
const whiteMaps = new WeakSet<object>();

export function syncMassView(map: MassViewMap): void {
  const plan = isPlanPitch(map.getPitch());
  // On shaped ground, and in the white view, the floors are drawn with the roofs. The map is slow to empty a layer, so for a moment both would show.
  if (map.getLayer(MASS_LAYER)) map.setLayoutProperty(MASS_LAYER, 'visibility', plan || groundOn(map) || whiteMaps.has(map) ? 'none' : 'visible');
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
  /** How it meets shaped ground, on the map's own scale. Left out, the ground is flat. */
  footing?: { baseM: number; lowM: number };
}

/** The base goes this far into the ground, so no gap shows where the ground is drawn a little lower than it was measured. */
const BASE_DEPTH_M = 1;

type Box = { properties: object; geometry: { coordinates: Position[][] } };
interface BoxProperties {
  base: number;
  height: number;
  colour?: string;
  tone?: 0 | 1;
  selected?: boolean;
}
const colourOf = ({ colour, selected, tone }: BoxProperties) => colour ?? (selected ? MASS_SELECTED_COLOURS : MASS_COLOURS)[tone ? 'toneB' : 'toneA'];

/** The walls and top of an upright box, facing out. */
function boxFaces({ properties, geometry }: Box): RoofFace[] {
  const p = properties as BoxProperties;
  const { project, unproject } = localProjector(geometry.coordinates[0][0]);
  const given = geometry.coordinates[0].slice(0, -1);
  const ring = signedAreaM(given.map(project)) < 0 ? [...given].reverse() : given;
  const colour = colourOf(p);
  const walls = ring.map((a, i): RoofFace => {
    const b = ring[(i + 1) % ring.length];
    return { colour, even: true, points: [{ at: a, z: p.base }, { at: b, z: p.base }, { at: b, z: p.height }, { at: a, z: p.height }] };
  });
  const top = (triangulate(ring.map(project)) ?? []).map((t): RoofFace => ({ colour, even: true, points: t.map((m) => ({ at: unproject(m), z: p.height })) }));
  return [...walls, ...top];
}

const lifted = ({ faces, lines }: RoofDrawing, footM: number): RoofDrawing => {
  const up = (p: Point3): Point3 => ({ at: p.at, z: p.z + footM });
  return { faces: faces.map((f) => ({ ...f, points: f.points.map(up), footM })), lines: lines.map((l) => ({ ...l, ends: [up(l.ends[0]), up(l.ends[1])], footM })) };
};

/**
 * One building standing on shaped ground. MapLibre would raise each room by the ground under its own middle and break
 * the floors up, so its floors are drawn here instead, all from one level, on a base that runs down into the ground.
 */
export function standingOn(boxes: Box[], { parts, still, footing }: MassBuilding): RoofDrawing {
  if (!footing) return { faces: [], lines: [] };
  const { baseM, lowM } = footing;
  const floors = lifted({ faces: boxes.flatMap(boxFaces).map((f) => ({ ...f, still })), lines: [] }, baseM);
  const under = parts.filter((p) => (p.from ?? 1) === 1).flatMap((p) => p.rings).map((ring): Box => ({ properties: { base: lowM - BASE_DEPTH_M, height: baseM, colour: BASE_COLOUR }, geometry: { coordinates: [[...ring, ring[0]]] } }));
  return { faces: [...floors.faces, ...under.flatMap(boxFaces).map((f) => ({ ...f, still: true }))], lines: [] };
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

/** One building all in white, as its form alone: no storeys, rooms or picked block, only the outline of what is picked. */
export function whiteDrawing(given: MassBuilding): RoofDrawing {
  const b = given.bare ? { ...given, parts: given.parts.map(({ roof: _roof, ...p }) => p) } : given;
  const { parts, heights, heads, still, footing } = b;
  const walls = parts.flatMap((p) => p.rings.map((ring): Box => ({ properties: { base: topOf(heights, (p.from ?? 1) - 1), height: topOf(heights, p.storeys) }, geometry: { coordinates: [[...ring, ring[0]]] } })));
  const boxes = [...walls, ...roofCollection(parts, heights, heads).features];
  const body = footing ? standingOn(boxes, b) : { faces: boxes.flatMap(boxFaces).map((f) => ({ ...f, still })), lines: [] };
  const top = b.bare ? { faces: [], lines: [] } : lifted(roofDrawing(b), footing?.baseM ?? 0);
  return {
    faces: [...body.faces, ...top.faces].map((f) => ({ ...f, colour: WHITE_VIEW_COLOURS.building, modelled: true })),
    lines: top.lines.map((l) => (l.colour === PLAN_COLOURS.selected ? l : { ...l, colour: WHITE_VIEW_COLOURS.edge })),
  };
}

/** Everything standing on the lot. Buildings made of apartments are cut off above `top` floors, and show their top floor when `roof` is off. `white` draws them all as plain white forms. */
export function setMassData(map: MapLibreMap, buildings: MassBuilding[], top = Infinity, roof = true, white = false): void {
  const boxesOf = ({ parts: given, heights, homes, heads, still, bare }: MassBuilding, plain: (parts: MassPart[], heights: FloorHeights) => { features: Box[] }, roofs: boolean): Box[] => {
    const parts = bare ? given.map(({ roof: _roof, ...p }) => p) : given;
    const built = homes ? apartmentCollection(homes, heights, top) : plain(parts, heights);
    const features = [...built.features, ...(roofs && (roof || !homes) ? roofCollection(parts, heights, heads).features : [])];
    return still ? features.map((f) => ({ ...f, properties: { ...f.properties, still: true } })) : features;
  };
  const collection = (features: Box[]) => ({ type: 'FeatureCollection', features }) as Parameters<GeoJSONSource['setData']>[0];
  (map.getSource(MASS_SOURCE) as GeoJSONSource | undefined)?.setData(collection(buildings.filter((b) => !b.footing).flatMap((b) => boxesOf(b, massParts, true))));
  (map.getSource(MASS_PLAN_SOURCE) as GeoJSONSource | undefined)?.setData(collection(buildings.flatMap((b) => boxesOf(b, massPlanParts, false))));
  const roofs = white ? buildings.map(whiteDrawing) : [
    ...buildings.filter((b) => b.footing).map((b) => standingOn(boxesOf(b, massParts, true), b)),
    ...buildings.filter((b) => (roof || !b.homes) && !b.bare).map((b) => lifted(roofDrawing(b), b.footing?.baseM ?? 0)),
  ];
  if (white) whiteMaps.add(map);
  else whiteMaps.delete(map);
  syncMassView(map);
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
