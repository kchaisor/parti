import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { cameraOf } from '../lib/sketch/boxCamera';
import type { BoxView, PenSample, PenStroke, ScreenPx } from '../lib/sketch/boxSketch';
import { BOX_MIN_PITCH_DEG } from '../lib/sketch/tolerances';
import { BOX_STYLE } from '../theme';

export const isTilted = (pitchDeg: number) => pitchDeg >= BOX_MIN_PITCH_DEG;

export function groundAt(map: MapLibreMap, screen: ScreenPx): Position | null {
  const ll = map.unproject([screen.x, screen.y]);
  if (!Number.isFinite(ll.lng) || !Number.isFinite(ll.lat)) return null;
  const back = map.project([ll.lng, ll.lat]);
  return Math.hypot(back.x - screen.x, back.y - screen.y) <= BOX_STYLE.groundRoundTripPx ? [ll.lng, ll.lat] : null;
}

export const penSample = (map: MapLibreMap, screen: ScreenPx): PenSample => ({ screen: { x: screen.x, y: screen.y }, ground: groundAt(map, screen) });

export interface ClientPoint {
  clientX: number;
  clientY: number;
}

// Chrome floors MouseEvent client coordinates to whole pixels; the PointerEvent fired just before keeps the fraction.
export function subPixel(point: ScreenPx, mouse: ClientPoint | undefined, pointer: ClientPoint | null): ScreenPx {
  if (!mouse || !pointer) return point;
  const dx = pointer.clientX - mouse.clientX;
  const dy = pointer.clientY - mouse.clientY;
  return dx >= 0 && dx < 1 && dy >= 0 && dy < 1 ? { x: point.x + dx, y: point.y + dy } : point;
}

export function boxView(map: MapLibreMap): BoxView | null {
  const centre = map.getCenter();
  const camera = cameraOf({
    center: [centre.lng, centre.lat],
    zoom: map.getZoom(),
    pitchDeg: map.getPitch(),
    bearingDeg: map.getBearing(),
    fovDeg: map.getVerticalFieldOfView(),
    heightPx: map.getCanvas().clientHeight,
  });
  if (!camera) return null;
  return {
    camera,
    project: (p) => {
      const s = map.project(p);
      return { x: s.x, y: s.y };
    },
    pitchDeg: map.getPitch(),
  };
}

export interface PenState {
  ground: PenStroke;
  upright: PenStroke;
  phase: 'ground' | 'upright' | null;
}

export const emptyPen = (): PenState => ({ ground: [], upright: [], phase: null });

export const penForRetry = (ground: PenStroke): PenState => ({ ground, upright: [], phase: null });
