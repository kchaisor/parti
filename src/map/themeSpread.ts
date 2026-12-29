import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { BASEMAP_COLOURS, THEME_CHANGE_MS, cssOf, rgbOf, type MapTheme } from '../theme';

/*
 * A plain canvas over the map holds a picture of the old map. Squares take it away in a wave: out from the lot when it
 * opens, back in to it when it closes. It is not drawn with WebGL, so it does not depend on how a phone's graphics behave.
 */
/** Shares of the whole wave: how uneven its edge is, and how long each square lasts. */
const RAGGED = 0.14;
const LIFE = 0.4;
/** A phone that stalls while the lot loads plays the rest of the wave instead of skipping it. */
const LONGEST_FRAME_MS = 50;

export type Flow = 'out' | 'in';

/** The squares get bigger with the screen, so they read as pixels on a phone and on a desktop. */
export const blockPx = (width: number, height: number): number => Math.max(26, Math.round(Math.min(width, height) / 20));

/** How far through its own change a square is, from below 0 (not begun) to 1 (gone). `far` is 0 at the lot and 1 in the furthest corner. */
export function ageOf(share: number, far: number, luck: number, flow: Flow): number {
  const turn = flow === 'out' ? far : 1 - far;
  return (share * (1 + RAGGED + LIFE) - turn - RAGGED * luck) / LIFE;
}

/** What to draw for a square: the old map as one flat colour, and a square of the new tone over it that grows, then shrinks. */
export function squareAt(age: number): { old: boolean; size: number } {
  if (age < 0.25) return { old: true, size: 0 };
  if (age < 0.55) return { old: true, size: (age - 0.25) / 0.3 };
  return { old: false, size: Math.max(0, Math.min(1, (1 - age) / 0.45)) };
}

interface Square { x: number; y: number; far: number; luck: number; old: string; tone: string; done: boolean }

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
  const small = document.createElement('canvas');
  small.width = cols;
  small.height = rows;
  const mosaic = small.getContext('2d', { willReadFrequently: true });
  if (!ctx || !mosaic || !w || !h) return false;

  const ground = BASEMAP_COLOURS[from].ground;
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // The picture is only there to copy in the same turn as it was drawn.
  map.redraw();
  ctx.drawImage(source, 0, 0);
  // A wave cut short is part of the picture for the next one.
  const before = running.get(map);
  if (before) ctx.drawImage(before.canvas, 0, 0, canvas.width, canvas.height);
  stopSpread(map);

  const scale = canvas.width / w;
  mosaic.imageSmoothingQuality = 'high';
  mosaic.drawImage(canvas, 0, 0, cols * block * scale, rows * block * scale, 0, 0, cols, rows);
  const { data } = mosaic.getImageData(0, 0, cols, rows);
  const lot = map.project(at);
  const farthest = Math.max(...[[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => Math.hypot(x - lot.x, y - lot.y)));
  const [dark, light] = [rgbOf(ground), rgbOf(BASEMAP_COLOURS[from === 'dark' ? 'light' : 'dark'].ground)];
  const squares = Array.from({ length: cols * rows }, (_, i): Square => {
    const [x, y] = [i % cols, Math.floor(i / cols)];
    const mix = 0.55 + 0.4 * Math.random();
    const [r, g, b, a] = data.subarray(i * 4, i * 4 + 4);
    return {
      x,
      y,
      far: Math.min(1, Math.hypot((x + 0.5) * block - lot.x, (y + 0.5) * block - lot.y) / farthest),
      luck: Math.random(),
      old: a === 255 ? cssOf([r, g, b]) : ground,
      tone: cssOf(dark.map((c, k) => c + (light[k] - c) * mix)),
      done: false,
    };
  });

  canvas.className = 'theme-spread';
  canvas.setAttribute('aria-hidden', 'true');
  source.after(canvas);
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
      const { old, size } = squareAt(age);
      ctx.clearRect(x, y, sw, sh);
      if (old) {
        ctx.fillStyle = s.old;
        ctx.fillRect(x, y, sw, sh);
      }
      const [iw, ih] = [Math.round(sw * size), Math.round(sh * size)];
      ctx.fillStyle = s.tone;
      ctx.fillRect(x + ((sw - iw) >> 1), y + ((sh - ih) >> 1), iw, ih);
      s.done = age >= 1;
    }
    running.set(map, { canvas, frame: requestAnimationFrame(draw) });
  };
  running.set(map, { canvas, frame: requestAnimationFrame(draw) });
  return true;
}
