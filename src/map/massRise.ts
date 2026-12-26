import type { ExpressionSpecification, Map as MapLibreMap } from 'maplibre-gl';
import { MASS_LAYER } from './mass';

export const RISE_MS = 320;

const running = new WeakMap<object, number>();

/** How far each map's new building has risen, from 0 to 1. */
const shares = new WeakMap<object, number>();
export const riseShare = (map: object): number => shares.get(map) ?? 1;

type RiseMap = Pick<MapLibreMap, 'getLayer' | 'setPaintProperty'>;

function setRise(map: RiseMap, share: number): void {
  shares.set(map, share);
  if (!map.getLayer(MASS_LAYER)) return;
  const scaled = (name: string): ExpressionSpecification => (share >= 1 ? ['get', name] : ['case', ['has', 'still'], ['get', name], ['*', ['get', name], share]]);
  map.setPaintProperty(MASS_LAYER, 'fill-extrusion-height', scaled('height'));
  map.setPaintProperty(MASS_LAYER, 'fill-extrusion-base', scaled('base'));
}

/** Jump to full height, dropping a rise in progress. */
export function finishRise(map: RiseMap): void {
  const frame = running.get(map);
  if (frame === undefined) return;
  cancelAnimationFrame(frame);
  running.delete(map);
  setRise(map, 1);
}

/** Grow a new building out of the ground, so it reads as made from the outline just drawn. */
export function startRise(map: RiseMap): void {
  finishRise(map);
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const start = performance.now();
  const tick = (now: number) => {
    const t = Math.min(1, Math.max(0, (now - start) / RISE_MS));
    setRise(map, 1 - (1 - t) ** 3);
    if (t < 1) running.set(map, requestAnimationFrame(tick));
    else running.delete(map);
  };
  setRise(map, 0);
  running.set(map, requestAnimationFrame(tick));
}
