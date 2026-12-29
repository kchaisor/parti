import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { BASEMAP_COLOURS, THEME_CHANGE_MS, maskOf, type MapTheme } from '../theme';

/*
 * A plain canvas over the map holds a picture of the old map. A soft circle takes it away: it grows out from the lot when
 * it opens, and closes back in to it. It is not drawn with WebGL, so it does not depend on how a phone's graphics behave.
 */
/** How wide the gradient is, as a share of the way from the lot to the furthest corner of the screen. */
const SOFT = 0.7;
const STOPS = 16;
/** A phone that stalls while the lot loads plays the rest of the spread instead of skipping it. */
const LONGEST_FRAME_MS = 50;

export type Flow = 'out' | 'in';

const within = (t: number) => Math.min(1, Math.max(0, t));
const eased = (t: number) => (1 - Math.cos(Math.PI * within(t))) / 2;

/** Where the gradient ends. Distances are 0 at the lot and 1 in the furthest corner. It starts SOFT nearer the lot. */
export const edgeAt = (share: number, flow: Flow): number => eased(flow === 'out' ? share : 1 - share) * (1 + SOFT);

/** How much of the new map shows at a distance from the lot, from 0 to 1. */
export function shownAt(far: number, share: number, flow: Flow): number {
  const inside = eased((edgeAt(share, flow) - far) / SOFT);
  return flow === 'out' ? inside : 1 - inside;
}

const running = new WeakMap<MapLibreMap, { canvas: HTMLCanvasElement; frame: number }>();

export function stopSpread(map: MapLibreMap): void {
  const now = running.get(map);
  if (!now) return;
  cancelAnimationFrame(now.frame);
  now.canvas.remove();
  running.delete(map);
}

/** Covers the map with a picture of itself and starts taking it away. Change the colours straight after. False when it could not. */
export function startSpread(map: MapLibreMap, at: Position, from: MapTheme, flow: Flow): boolean {
  const source = map.getCanvas();
  const { clientWidth: w, clientHeight: h } = source;
  const [canvas, picture] = [0, 1].map(() => {
    const c = document.createElement('canvas');
    c.width = source.width;
    c.height = source.height;
    return c;
  });
  const [ctx, old] = [canvas, picture].map((c) => c.getContext('2d'));
  if (!ctx || !old || !w || !h) return false;

  old.fillStyle = BASEMAP_COLOURS[from].ground;
  old.fillRect(0, 0, picture.width, picture.height);
  // The map's own picture is only there to copy in the same turn as it was drawn.
  map.redraw();
  old.drawImage(source, 0, 0);
  // A spread cut short is part of the picture for the next one.
  const before = running.get(map);
  if (before) old.drawImage(before.canvas, 0, 0, picture.width, picture.height);
  stopSpread(map);

  canvas.className = 'theme-spread';
  canvas.setAttribute('aria-hidden', 'true');
  ctx.drawImage(picture, 0, 0);
  source.after(canvas);
  const scale = canvas.width / w;
  let [last, played] = [performance.now(), 0];
  const draw = () => {
    const now = performance.now();
    played += Math.min(LONGEST_FRAME_MS, Math.max(0, now - last));
    last = now;
    const share = played / THEME_CHANGE_MS;
    if (share >= 1) return stopSpread(map);
    // The lot moves on screen as the map zooms, and the circle stays on it.
    const lot = map.project(at);
    const reach = Math.max(...[[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => Math.hypot(x - lot.x, y - lot.y)));
    const edge = Math.max(0.001, edgeAt(share, flow));
    const mask = ctx.createRadialGradient(lot.x * scale, lot.y * scale, 0, lot.x * scale, lot.y * scale, edge * reach * scale);
    for (let i = 0; i <= STOPS; i++) mask.addColorStop(i / STOPS, maskOf(shownAt((i / STOPS) * edge, share, flow)));
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(picture, 0, 0);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = mask;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    running.set(map, { canvas, frame: requestAnimationFrame(draw) });
  };
  running.set(map, { canvas, frame: requestAnimationFrame(draw) });
  return true;
}
