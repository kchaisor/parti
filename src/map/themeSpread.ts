import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { BASEMAP_COLOURS, THEME_CHANGE_MS, type MapTheme } from '../theme';

/*
 * The old page stays on top and a circle takes it away: it grows out from the lot when it opens, and closes back in to it.
 * The map is a picture on a plain canvas, so it does not depend on how a phone's graphics behave. The cards and controls
 * are copies of themselves in the old colours, and the real ones show only where the circle has passed.
 */
/** A phone that stalls while the lot loads plays the rest of the spread instead of skipping it. */
const LONGEST_FRAME_MS = 50;

export type Flow = 'out' | 'in';
export interface Circle { x: number; y: number; r: number }

/** The circle's radius, as a share of the way from the lot to the furthest corner of the screen. */
export function radiusAt(share: number, flow: Flow): number {
  const t = Math.min(1, Math.max(0, flow === 'out' ? share : 1 - share));
  return (1 - Math.cos(Math.PI * t)) / 2;
}

/** A clip path for an element whose top left corner is at `left`, `top`. Unlike a mask it leaves shadows and overflow alone. */
export function clipTo({ x, y, r }: Circle, side: 'inside' | 'outside', left = 0, top = 0): string {
  const [cx, cy, d] = [x - left, y - top, r * 2].map((n) => n.toFixed(1));
  const radius = r.toFixed(1);
  if (side === 'inside') return `circle(${radius}px at ${cx}px ${cy}px)`;
  return `path(evenodd, "M-9999 -9999H19999V19999H-9999ZM${cx} ${cy}m-${radius} 0a${radius} ${radius} 0 1 0 ${d} 0a${radius} ${radius} 0 1 0 -${d} 0Z")`;
}

/** Everything drawn over the map: what MapLibre puts beside its canvas, then the cards. */
function hudOf(map: MapLibreMap): { app: HTMLElement; onMap: HTMLElement[]; cards: HTMLElement[] } | null {
  const container = map.getContainer();
  const app = container.closest<HTMLElement>('.app');
  if (!app) return null;
  const kids = (el: HTMLElement) => [...el.children] as HTMLElement[];
  return { app, onMap: kids(container).filter((el) => el !== map.getCanvasContainer()), cards: kids(app).filter((el) => el !== container) };
}

/** A copy that looks the same as it does now. Without names, so its radio buttons don't switch the real ones off. */
function copyOf(el: HTMLElement, scrolled: [Element, number][]): Node {
  const copy = el.cloneNode(true) as HTMLElement;
  const [from, to] = [el, copy].map((root) => [root, ...root.querySelectorAll<HTMLElement>('*')]);
  to.forEach((node, i) => {
    const was = from[i];
    if (was.scrollTop > 0) scrolled.push([node, was.scrollTop]);
    if (node instanceof HTMLInputElement && was instanceof HTMLInputElement) {
      node.removeAttribute('name');
      node.value = was.value;
      node.checked = was.checked;
    }
  });
  return copy;
}

function copyHud(map: MapLibreMap): HTMLElement | null {
  const hud = hudOf(map);
  if (!hud) return null;
  const old = document.createElement('div');
  old.className = 'app theme-old';
  old.dataset.theme = hud.app.dataset.theme;
  old.setAttribute('aria-hidden', 'true');
  old.inert = true;
  const scrolled: [Element, number][] = [];
  const onMap = document.createElement('div');
  onMap.className = map.getContainer().className;
  onMap.append(...hud.onMap.map((el) => copyOf(el, scrolled)));
  old.append(onMap, ...hud.cards.map((el) => copyOf(el, scrolled)));
  document.body.append(old);
  // Scroll can only be set once it is on the page.
  for (const [copy, top] of scrolled) copy.scrollTop = top;
  return old;
}

interface Running { canvas: HTMLCanvasElement; hud: HTMLElement | null; clipped: Set<HTMLElement>; frame: number }
const running = new WeakMap<MapLibreMap, Running>();

export function stopSpread(map: MapLibreMap): void {
  const now = running.get(map);
  if (!now) return;
  cancelAnimationFrame(now.frame);
  now.canvas.remove();
  now.hud?.remove();
  for (const el of now.clipped) el.style.clipPath = '';
  running.delete(map);
}

/** Keeps the old page on top and starts taking it away. Change the colours straight after. False when it could not. */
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
  const now: Running = { canvas, hud: copyHud(map), clipped: new Set(), frame: 0 };
  running.set(map, now);

  const scale = canvas.width / w;
  const [oldSide, newSide] = flow === 'out' ? (['outside', 'inside'] as const) : (['inside', 'outside'] as const);
  const was = map.project(at);
  let [last, played] = [performance.now(), 0];
  const draw = () => {
    const time = performance.now();
    played += Math.min(LONGEST_FRAME_MS, Math.max(0, time - last));
    last = time;
    const share = played / THEME_CHANGE_MS;
    if (share >= 1) return stopSpread(map);
    // The circle stays on the lot that shows inside it: in the new map, which zooms, or in the old picture, which is still.
    const lot = flow === 'out' ? map.project(at) : was;
    const r = radiusAt(share, flow) * Math.max(...[[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => Math.hypot(x - lot.x, y - lot.y)));

    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(picture, 0, 0);
    ctx.globalCompositeOperation = oldSide === 'outside' ? 'destination-out' : 'destination-in';
    ctx.beginPath();
    ctx.arc(lot.x * scale, lot.y * scale, r * scale, 0, Math.PI * 2);
    ctx.fill();

    const hud = hudOf(map);
    if (now.hud && hud) {
      const frame = map.getContainer().getBoundingClientRect();
      const circle = { x: lot.x + frame.left, y: lot.y + frame.top, r };
      now.hud.style.clipPath = clipTo(circle, oldSide);
      const places = [...hud.onMap, ...hud.cards].map((el) => [el, el.getBoundingClientRect()] as const);
      for (const [el, { left, top }] of places) {
        el.style.clipPath = clipTo(circle, newSide, left, top);
        now.clipped.add(el);
      }
    }
    now.frame = requestAnimationFrame(draw);
  };
  now.frame = requestAnimationFrame(draw);
  return true;
}
