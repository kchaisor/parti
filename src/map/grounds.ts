import type { ExpressionSpecification, GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { PolygonGeometry, Position } from '../lib/geo';
import type { Ground } from '../lib/ground';
import type { Tree } from '../lib/site';
import { footprintOf } from '../lib/sketch/clip';
import { TREE_SIZES, type GroundArea, type Grounds, type Picked } from '../lib/sketch/grounds';
import { localProjector } from '../lib/sketch/projection';
import { GROUNDS_STYLE, GROUND_COLOURS, TREE_COLOURS } from '../theme';
import { DRAPED } from './draped';
import { isPlanPitch } from './mass';
import { addRoofLayer, setRoofs, type Point3, type RoofFace } from './roofLayer';
import { FILL_LAYER } from './sketch';

const SOURCE = 'grounds';
const AREA_LAYER = 'grounds-area';
const CROWN_LAYER = 'grounds-crown';
const PICKED_LAYER = 'grounds-picked';
/** Trees standing up in the tilted view. */
export const TREES_LAYER = 'trees';
/** Everything about the site goes on top of the lawn. */
const UNDER = ['site-contour', 'sun-shadow-fill', FILL_LAYER];

export interface GroundsView {
  grounds: Grounds | undefined;
  picked?: Picked;
  parcel: PolygonGeometry | null;
  /** Trees already on the lot, drawn standing up beside the new ones. */
  existing: Tree[];
  ground: Ground | null;
  /** Trees a building now stands on, by their place in the list. They are not drawn. */
  buried: number[];
}

const views = new WeakMap<object, GroundsView>();
/** Areas never change in place, so each is cut to the lot once. */
const cut = new WeakMap<GroundArea, { parcel: PolygonGeometry; rings: Position[][] }>();

function onLot(area: GroundArea, parcel: PolygonGeometry): Position[][] {
  const kept = cut.get(area);
  if (kept?.parcel === parcel) return kept.rings;
  const shown = footprintOf(area.ring, parcel, true);
  const rings = shown.kind === 'ok' ? shown.rings : shown.kind === 'empty' ? [] : [area.ring];
  cut.set(area, { parcel, rings });
  return rings;
}

/** Points evenly around a spot, the first one turned by `from`. */
function around(at: Position, radiusM: number, sides: number, from = 0): Position[] {
  const { unproject } = localProjector(at);
  return Array.from({ length: sides }, (_, i) => {
    const turn = from + (i / sides) * 2 * Math.PI;
    return unproject([radiusM * Math.cos(turn), radiusM * Math.sin(turn)]);
  });
}

type Role = 'lawn' | 'planting' | 'paving' | 'crown' | 'picked';
const feature = (role: Role, ring: Position[]) => ({ type: 'Feature' as const, properties: { role }, geometry: { type: 'Polygon' as const, coordinates: [[...ring, ring[0]]] } });

export function groundsCollection({ grounds, picked, parcel, buried }: GroundsView) {
  const { trees = [], areas = [] } = (parcel && grounds) || {};
  const chosen = !picked || !parcel ? [] : 'tree' in picked ? trees.slice(picked.tree, picked.tree + 1).map((t) => around(t.at, TREE_SIZES[t.size].canopyM / 2, 32)) : areas.slice(picked.area, picked.area + 1).map((a) => a.ring);
  return {
    type: 'FeatureCollection' as const,
    features: [
      ...areas.flatMap((a) => onLot(a, parcel!).map((ring) => feature(a.kind, ring))),
      ...trees.flatMap((t, i) => (buried.includes(i) ? [] : [feature('crown', around(t.at, TREE_SIZES[t.size].canopyM / 2, 32))])),
      ...chosen.map((ring) => feature('picked', ring)),
    ],
  };
}

/** The outline of a crown from the bottom up: shares of its height and of its radius. */
const CROWN: [up: number, out: number][] = [[0.28, 0.5], [0.46, 0.95], [0.68, 1], [0.88, 0.62], [1, 0.12]];
const CROWN_SIDES = 9;
const TRUNK_SIDES = 5;
/** Into the ground, so no gap shows on a slope. */
const ROOT_M = 0.6;

/** A tree as flat faces. Each is turned its own way, so a row of them doesn't look stamped. */
export function treeFaces({ at, heightM, radiusM, baseM, colour }: { at: Position; heightM: number; radiusM: number; baseM: number; colour: string }): RoofFace[] {
  const turn = ((Math.abs(at[0] * 1e6) + Math.abs(at[1] * 1e6)) % 7) / 7;
  const loop = (out: number, z: number, sides: number): Point3[] => around(at, out, sides, turn * 2 * Math.PI).map((p) => ({ at: p, z }));
  const between = (low: Point3[], high: Point3[], tint: string): RoofFace[] =>
    low.map((a, i) => {
      const j = (i + 1) % low.length;
      return { points: [a, low[j], high[j], high[i]], colour: tint, still: true };
    });
  const trunkM = Math.max(0.12, radiusM * 0.06);
  const loops = CROWN.map(([up, out]) => loop(out * radiusM, baseM + up * heightM, CROWN_SIDES));
  return [
    ...between(loop(trunkM, baseM - ROOT_M, TRUNK_SIDES), loop(trunkM, baseM + 0.4 * heightM, TRUNK_SIDES), TREE_COLOURS.trunk),
    ...loops.slice(1).flatMap((high, i) => between(loops[i], high, colour)),
    { points: [...loops[0]].reverse(), colour, still: true },
    { points: loops[loops.length - 1], colour, still: true },
  ];
}

export function treesStanding({ grounds, picked, parcel, existing, ground, buried }: GroundsView): RoofFace[] {
  if (!grounds || !parcel) return [];
  const baseM = (at: Position) => (ground ? ground.at(at) - ground.datumM : 0);
  const chosen = picked && 'tree' in picked ? picked.tree : -1;
  return [
    ...(grounds.trees ?? []).flatMap((t, i) => (buried.includes(i) ? [] : treeFaces({ at: t.at, heightM: TREE_SIZES[t.size].heightM, radiusM: TREE_SIZES[t.size].canopyM / 2, baseM: baseM(t.at), colour: i === chosen ? TREE_COLOURS.picked : TREE_COLOURS.crown }))),
    ...existing.flatMap((t) => treeFaces({ at: t.at, heightM: t.heightM, radiusM: t.canopyRadiusM, baseM: baseM(t.at), colour: TREE_COLOURS.existing })),
  ];
}

export function addGroundsLayers(map: MapLibreMap): void {
  if (map.getSource(SOURCE)) return;
  // Without simplification the pieces an area is cut into keep meeting exactly.
  map.addSource(SOURCE, { ...DRAPED, data: { type: 'FeatureCollection', features: [] }, tolerance: 0 });
  const only = (...roles: Role[]): ExpressionSpecification => ['in', ['get', 'role'], ['literal', roles]];
  const before = UNDER.find((id) => map.getLayer(id));
  const { lawn, planting, paving, picked } = GROUND_COLOURS;
  map.addLayer(
    { id: AREA_LAYER, type: 'fill', source: SOURCE, filter: only('lawn', 'planting', 'paving'), paint: { 'fill-color': ['match', ['get', 'role'], 'lawn', lawn, 'planting', planting, paving], 'fill-opacity': GROUNDS_STYLE.areaOpacity, 'fill-antialias': false } },
    before,
  );
  map.addLayer({ id: CROWN_LAYER, type: 'fill', source: SOURCE, filter: only('crown'), paint: { 'fill-color': TREE_COLOURS.crown, 'fill-opacity': GROUNDS_STYLE.crownOpacity } }, before);
  map.addLayer({ id: PICKED_LAYER, type: 'line', source: SOURCE, filter: only('picked'), paint: { 'line-color': picked, 'line-width': GROUNDS_STYLE.pickedWidth } }, map.getLayer(FILL_LAYER) ? FILL_LAYER : undefined);
  const plan = () => isPlanPitch(map.getPitch());
  addRoofLayer(map, plan, undefined, TREES_LAYER);
  // Graphics can be taken away from a page in the background. MapLibre brings back every layer but this kind.
  map.on?.('webglcontextrestored', () => {
    const add = () => addRoofLayer(map, plan, undefined, TREES_LAYER);
    if (map.getLayer(AREA_LAYER)) add();
    else map.once('style.load', add);
  });
}

function draw(map: MapLibreMap, view: GroundsView): void {
  (map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData(groundsCollection(view) as Parameters<GeoJSONSource['setData']>[0]);
  setRoofs(map, { faces: treesStanding(view), lines: [] }, TREES_LAYER);
}

export function setGrounds(map: MapLibreMap, view: GroundsView): void {
  views.set(map, view);
  draw(map, view);
}

/** Shows the ground as it would be, while something is dragged. Null goes back to how it is. */
export function previewGrounds(map: MapLibreMap, change: Pick<GroundsView, 'grounds' | 'picked'> | null): void {
  const view = views.get(map);
  if (view) draw(map, { ...view, ...change });
}
