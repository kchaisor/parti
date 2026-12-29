import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { BASEMAP_COLOURS, THEME_CHANGE_MS, type MapTheme } from '../theme';

/*
 * A plain canvas over the map holds a picture of the old map. Fine squares take it away in a wave: out from the lot when it
 * opens, back in to it when it closes. It is not drawn with WebGL, so it does not depend on how a phone's graphics behave.
 */
/** Shares of the whole wave: how far the squares scatter at its edge, and how long each one lasts. */
const RAGGED = 0.32;
const LIFE = 0.36;
/** The part of its life a square takes to turn to the new ground. The new map comes through it in the rest. */
const FILLED = 0.5;
/** A phone that stalls while the lot loads plays the rest of the wave instead of skipping it. */
const LONGEST_FRAME_MS = 50;

export type Flow = 'out' | 'in';

/** Small enough to look fine, big enough to read as pixels on a phone and on a desktop. */
export const blockPx = (width: number, height: number): number => Math.max(11, Math.round(Math.min(width, height) / 45));

const eased = (t: number) => (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, t)))) / 2;

/** How far through its own change a square is, from below 0 (not begun) to 1 (gone). `far` is 0 at the lot and 1 in the furthest corner. */
export function ageOf(share: number, far: number, luck: number, flow: Flow): number {
  const turn = flow === 'out' ? far : 1 - far;
  return (eased(share) * (1 + RAGGED + LIFE) - turn - RAGGED * luck) / LIFE;
}

/** How solid a square of the new ground is, and whether it still lies over the old map or already over the new one. */
export function squareAt(age: number): { over: 'old' | 'new'; solid: number } {
  if (age < FILLED) return { over: 'old', solid: Math.max(0, age / FILLED) };
  return { over: 'new', solid: 1 - eased((age - FILLED) / (1 - FILLED)) };
}

interface Square { x: number; y: number; far: number; luck: number; solid: number; done: boolean }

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
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext('2d');
  const block = blockPx(w, h);
  const [cols, rows] = [Math.ceil(w / block), Math.ceil(h / block)];
  if (!ctx || !w || !h) return false;

  ctx.fillStyle = BASEMAP_COLOURS[from].ground;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // The picture is only there to copy in the same turn as it was drawn.
  map.redraw();
  ctx.drawImage(source, 0, 0);
  // A wave cut short is part of the picture for the next one.
  const before = running.get(map);
  if (before) ctx.drawImage(before.canvas, 0, 0, canvas.width, canvas.height);
  stopSpread(map);

  const scale = canvas.width / w;
  const lot = map.project(at);
  const farthest = Math.max(...[[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => Math.hypot(x - lot.x, y - lot.y)));
  const squares = Array.from({ length: cols * rows }, (_, i): Square => {
    const [x, y] = [i % cols, Math.floor(i / cols)];
    const far = Math.min(1, Math.hypot((x + 0.5) * block - lot.x, (y + 0.5) * block - lot.y) / farthest);
    return { x, y, far, luck: Math.random(), solid: 0, done: false };
  });

  canvas.className = 'theme-spread';
  canvas.setAttribute('aria-hidden', 'true');
  source.after(canvas);
  ctx.fillStyle = BASEMAP_COLOURS[from === 'dark' ? 'light' : 'dark'].ground;
  const edge = (n: number) => Math.round(n * block * scale);
  let [last, played] = [performance.now(), 0];
  const draw = () => {
    const now = performance.now();
    played += Math.min(LONGEST_FRAME_MS, Math.max(0, now - last));
    last = now;
    const share = played / THEME_CHANGE_MS;
    if (share >= 1) return stopSpread(map);
    for (const s of squares) {
      const age = ageOf(share, s.far, s.luck, flow);
      if (s.done || age < 0) continue;
      const [x, y] = [edge(s.x), edge(s.y)];
      const [sw, sh] = [edge(s.x + 1) - x, edge(s.y + 1) - y];
      const { over, solid } = squareAt(age);
      if (over === 'new') ctx.clearRect(x, y, sw, sh);
      // Over the old map each frame adds to the last, so only the difference is laid on.
      ctx.globalAlpha = over === 'new' ? solid : (solid - s.solid) / (1 - s.solid);
      ctx.fillRect(x, y, sw, sh);
      s.solid = solid;
      s.done = age >= 1;
    }
    running.set(map, { canvas, frame: requestAnimationFrame(draw) });
  };
  running.set(map, { canvas, frame: requestAnimationFrame(draw) });
  return true;
}
