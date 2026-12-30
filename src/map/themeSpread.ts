import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { BASEMAP_COLOURS, THEME_CHANGE_MS, maskOf, type MapTheme } from '../theme';

/*
 * The old page stays on top and a soft circle takes it away: it grows out from the lot when it opens, and closes back in
 * to it. The map is a picture on a plain canvas, so it does not depend on how a phone's graphics behave. The cards and
 * controls are copies of themselves in the old colours, which fade as the gradient crosses them.
 */
/** How wide the gradient is, as a share of the way from the lot to the furthest corner of the screen. */
const SOFT = 0.5;
const STOPS = 16;
/** A phone that stalls while the lot loads plays the rest of the spread instead of skipping it. */
const LONGEST_FRAME_MS = 50;

export type Flow = 'out' | 'in';

const eased = (t: number) => (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, t)))) / 2;

/** Where the gradient ends. Distances are 0 at the lot and 1 in the furthest corner. It starts SOFT nearer the lot. */
export const edgeAt = (share: number, flow: Flow): number => eased(flow === 'out' ? share : 1 - share) * (1 + SOFT);

/** How much of the new page shows at a distance from the lot, from 0 to 1. */
export function shownAt(far: number, share: number, flow: Flow): number {
  const inside = eased((edgeAt(share, flow) - far) / SOFT);
  return flow === 'out' ? inside : 1 - inside;
}

/** Everything drawn over the map: what MapLibre puts beside its canvas, then the cards. */
function hudOf(map: MapLibreMap): { app: HTMLElement; onMap: HTMLElement[]; cards: HTMLElement[] } | null {
  const container = map.getContainer();
  const app = container.closest<HTMLElement>('.app');
  if (!app) return null;
  const kids = (el: HTMLElement) => [...el.children] as HTMLElement[];
  return { app, onMap: kids(container).filter((el) => el !== map.getCanvasContainer()), cards: kids(app).filter((el) => el !== container) };
}

/** MapLibre's controls sit in a box with no size, so they are masked one by one. */
const maskable = (onMap: HTMLElement[], cards: HTMLElement[]): HTMLElement[] => [
  ...onMap.flatMap((el) => (el.matches('.maplibregl-control-container') ? [...el.querySelectorAll<HTMLElement>('.maplibregl-ctrl')] : [el])),
  ...cards,
];
const placeOf = (el: HTMLElement) => {
  const { left, top, width, height } = el.getBoundingClientRect();
  return { left, top, key: [left, top, width, height].join() };
};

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

interface Running { canvas: HTMLCanvasElement; hud: HTMLElement | null; masked: Set<HTMLElement>; frame: number }
const running = new WeakMap<MapLibreMap, Running>();

export function stopSpread(map: MapLibreMap): void {
  const now = running.get(map);
  if (!now) return;
  cancelAnimationFrame(now.frame);
  now.canvas.remove();
  now.hud?.remove();
  for (const el of now.masked) el.style.mask = '';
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
  const start = hudOf(map);
  const places = new Map(start ? maskable(start.onMap, start.cards).map((el) => [el, placeOf(el).key]) : []);
  const now: Running = { canvas, hud: copyHud(map), masked: new Set(), frame: 0 };
  running.set(map, now);

  const scale = canvas.width / w;
  const was = map.project(at);
  let [last, played] = [performance.now(), 0];
  const draw = () => {
    const time = performance.now();
    played += Math.min(LONGEST_FRAME_MS, Math.max(0, time - last));
    last = time;
    const share = played / THEME_CHANGE_MS;
    if (share >= 1) return stopSpread(map);
    // The gradient stays on the lot that shows inside it: in the new map, which zooms, or in the old picture, which is still.
    const lot = flow === 'out' ? map.project(at) : was;
    const reach = Math.max(...[[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => Math.hypot(x - lot.x, y - lot.y)));
    const edge = Math.max(0.001, edgeAt(share, flow));
    const shown = Array.from({ length: STOPS + 1 }, (_, i) => shownAt((i / STOPS) * edge, share, flow));

    const rub = ctx.createRadialGradient(lot.x * scale, lot.y * scale, 0, lot.x * scale, lot.y * scale, edge * reach * scale);
    shown.forEach((s, i) => rub.addColorStop(i / STOPS, maskOf(s)));
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(picture, 0, 0);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = rub;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const hud = hudOf(map);
    if (now.hud && hud) {
      const frame = map.getContainer().getBoundingClientRect();
      const gradient = (strengths: number[]) =>
        `radial-gradient(circle ${(edge * reach).toFixed(1)}px at ${(lot.x + frame.left).toFixed(1)}px ${(lot.y + frame.top).toFixed(1)}px, ${strengths.map(maskOf).join(', ')})`;
      now.hud.style.mask = gradient(shown.map((s) => 1 - s));
      const coming = gradient(shown);
      // A card that was there before and has not moved stays solid under its fading copy, so the map never shows through it.
      const moved = maskable(hud.onMap, hud.cards).map((el) => ({ el, ...placeOf(el) })).filter(({ el, key }) => places.get(el) !== key);
      for (const { el, left, top } of moved) {
        // The mask is the size of the page and laid from its corner. Not clipped to the card, so its shadow shows.
        el.style.mask = `${coming} ${-left}px ${-top}px / ${window.innerWidth}px ${window.innerHeight}px no-repeat`;
        el.style.maskClip = 'no-clip';
        now.masked.add(el);
      }
    }
    now.frame = requestAnimationFrame(draw);
  };
  now.frame = requestAnimationFrame(draw);
  return true;
}
