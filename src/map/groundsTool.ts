import type { Map as MapLibreMap } from 'maplibre-gl';
import type { PolygonGeometry, Position } from '../lib/geo';
import { areaAt, withArea, withTree, type Picked } from '../lib/sketch/grounds';
import { buriedTrees, canPlant } from '../lib/sketch/landscape';
import { polygonAreaM2 } from '../lib/sketch/measure';
import { RIGID_FREEHAND, rigidOutline } from '../lib/sketch/rigid';
import { buildingsOf, type Closed, type SketchAction } from '../lib/sketch/state';
import { outlineFromStroke } from '../lib/sketch/strokeOutline';
import { builtFootprint } from '../useOthers';
import { pickBuilding } from './blockOverlay';
import { previewGrounds } from './grounds';
import { removeInk, syncInk } from './inkOverlay';
import type { DirectGesture } from './touchInput';

type Px = { x: number; y: number };

const TAP_PX = 12;
const TRUNK_REACH_PX = 22;
const LEAST_AREA_M2 = 1;

const builtOn = (s: Closed, parcel: PolygonGeometry | null) =>
  buildingsOf(s).flatMap((b) => {
    const shape = builtFootprint(b, parcel);
    return shape.kind === 'ok' ? shape.rings : [];
  });

interface Hands {
  map: MapLibreMap;
  state: Closed;
  parcel: PolygonGeometry;
  /** The top floor shown, as in pickBuilding. */
  top: number;
  act: (action: SketchAction) => void;
}

/** Plants, picks and moves trees, and draws pieces of ground. A tap picks what is there, or plants a tree on open ground. */
export function groundsStroke({ map, state, parcel, top, act }: Hands, from: Px): DirectGesture | null {
  const tool = state.landscaping;
  if (!tool) return null;
  map.stop();
  const grounds = state.grounds ?? {};
  const trees = grounds.trees ?? [];
  const geoAt = (p: Px): Position => {
    const { lng, lat } = map.unproject([p.x, p.y]);
    return [lng, lat];
  };
  const pick = (picked: Picked) => act({ type: 'selectGround', picked });
  let moved = false;
  const isMove = (p: Px) => (moved ||= Math.hypot(p.x - from.x, p.y - from.y) >= TAP_PX);

  const lot = { parcel, built: builtOn(state, parcel) };
  const hidden = new Set(buriedTrees(trees, lot));
  const reach = trees.map((t, i) => {
    if (hidden.has(i)) return Infinity;
    const p = map.project(t.at);
    return Math.hypot(p.x - from.x, p.y - from.y);
  });
  const nearest = reach.indexOf(Math.min(...reach));
  if (nearest >= 0 && reach[nearest] <= TRUNK_REACH_PX) {
    let to = trees[nearest].at;
    return {
      move: (points) => {
        const p = points[points.length - 1];
        if (!p || !isMove(p)) return;
        const next = geoAt(p);
        // Held at the last good spot over a building or past the boundary.
        if (!canPlant(lot, next)) return;
        to = next;
        previewGrounds(map, { grounds: withTree(grounds, { ...trees[nearest], at: to }, nearest), picked: { tree: nearest } });
      },
      end: () => {
        if (moved) act({ type: 'setGrounds', grounds: withTree(grounds, { ...trees[nearest], at: to }, nearest), picked: { tree: nearest } });
        else pick({ tree: nearest });
      },
      cancel: () => previewGrounds(map, null),
    };
  }

  if ('tree' in tool) {
    return {
      move: (points) => points.forEach(isMove),
      end: () => {
        if (moved || pickBuilding(map, state, from, top) !== null) return;
        const at = geoAt(from);
        if (canPlant(lot, at)) act({ type: 'setGrounds', grounds: withTree(grounds, { at, size: tool.tree }) });
      },
      cancel: () => {},
    };
  }

  const { clientWidth, clientHeight } = map.getContainer();
  const fromCentre = (p: Px): Px => ({ x: p.x - clientWidth / 2, y: p.y - clientHeight / 2 });
  const stroke = [from];
  return {
    move: (points) => {
      for (const p of points) {
        const last = stroke[stroke.length - 1];
        if (Math.hypot(p.x - last.x, p.y - last.y) < 2) continue;
        stroke.push(p);
        isMove(p);
      }
      if (moved) syncInk(map, [stroke.map(fromCentre)]);
    },
    end: () => {
      removeInk(map);
      if (!moved) {
        const area = pickBuilding(map, state, from, top) === null ? areaAt(grounds, geoAt(from)) : null;
        act({ type: 'selectGround', picked: area === null ? null : { area } });
        return;
      }
      const outline = outlineFromStroke(stroke);
      if (!outline) return;
      const drawn = outline.points.map(geoAt);
      const ring = (!outline.curved && rigidOutline(drawn, RIGID_FREEHAND, (p) => map.project([p[0], p[1]]))) || drawn;
      if (polygonAreaM2(ring) >= LEAST_AREA_M2) act({ type: 'setGrounds', grounds: withArea(grounds, { kind: tool.area, ring }) });
    },
    cancel: () => removeInk(map),
  };
}
