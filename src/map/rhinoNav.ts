export const ORBIT_BEARING_DEG_PER_PX = 0.4;
export const ORBIT_PITCH_DEG_PER_PX = 0.4;
export const ZOOM_LEVELS_PER_PX = 0.01;

export const NAV_HINT_LABEL = 'Navigation: Rhino';
export const NAV_HINT_TITLE = 'Right-drag orbit · Shift-pan · Ctrl-zoom · scroll zooms at the cursor.';

const RIGHT_BUTTON = 2;

export type NavAction = 'orbit' | 'pan' | 'zoom';

export interface NavModifiers {
  button?: number;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

/** Live mode from modifiers. Ctrl wins over Shift. Used on mousemove and Shift/Ctrl key events during a right-drag. */
export function navMode(e: { shiftKey?: boolean; ctrlKey?: boolean }): NavAction {
  if (e.ctrlKey) return 'zoom';
  if (e.shiftKey) return 'pan';
  return 'orbit';
}

export function navAction(e: NavModifiers): NavAction | null {
  if (e.button !== RIGHT_BUTTON) return null;
  return navMode(e);
}

interface Px {
  x: number;
  y: number;
}
interface Geo {
  lng: number;
  lat: number;
}

export interface NavMap {
  getCenter(): Geo;
  getZoom(): number;
  getBearing(): number;
  getPitch(): number;
  getMinZoom(): number;
  getMaxZoom(): number;
  getMinPitch(): number;
  getMaxPitch(): number;
  project(p: Geo): Px;
  unproject(p: [number, number]): Geo;
  jumpTo(o: { center?: Geo; zoom?: number; bearing?: number; pitch?: number }): unknown;
}

export interface DragStart {
  pivot: Geo;
  pivotPx: Px;
  bearing: number;
  pitch: number;
  zoom: number;
}

export interface NavDrag {
  action: NavAction;
  start: DragStart;
  origin: Px;
  last: Px;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finite = (p: Geo) => Number.isFinite(p.lng) && Number.isFinite(p.lat);

export function beginDrag(map: NavMap, pivotPx: Px): DragStart {
  const unprojected = map.unproject([pivotPx.x, pivotPx.y]);
  const pivot = finite(unprojected) ? unprojected : map.getCenter();
  const anchored = finite(unprojected) ? pivotPx : map.project(pivot);
  return { pivot, pivotPx: anchored, bearing: map.getBearing(), pitch: map.getPitch(), zoom: map.getZoom() };
}

function holdPivot(map: NavMap, start: DragStart) {
  const now = map.project(start.pivot);
  const c = map.project(map.getCenter());
  map.jumpTo({ center: map.unproject([c.x + now.x - start.pivotPx.x, c.y + now.y - start.pivotPx.y]) });
}

export function orbitBy(map: NavMap, start: DragStart, dx: number, dy: number) {
  map.jumpTo({
    bearing: start.bearing + dx * ORBIT_BEARING_DEG_PER_PX,
    pitch: clamp(start.pitch - dy * ORBIT_PITCH_DEG_PER_PX, map.getMinPitch(), map.getMaxPitch()),
  });
  holdPivot(map, start);
}

export function zoomBy(map: NavMap, start: DragStart, dy: number) {
  map.jumpTo({ zoom: clamp(start.zoom - dy * ZOOM_LEVELS_PER_PX, map.getMinZoom(), map.getMaxZoom()) });
  holdPivot(map, start);
}

export function panBy(map: NavMap, ddx: number, ddy: number) {
  const c = map.project(map.getCenter());
  map.jumpTo({ center: map.unproject([c.x - ddx, c.y - ddy]) });
}

/** Re-anchor when the mode changes so the camera does not jump. Same-mode returns the current gesture. */
export function retargetNavDrag(map: NavMap, drag: NavDrag, mode: NavAction, point: Px): NavDrag {
  if (mode === drag.action) return drag;
  return { action: mode, start: beginDrag(map, point), origin: point, last: point };
}

export function applyNavMove(map: NavMap, drag: NavDrag, point: Px): void {
  const { action, start, origin, last } = drag;
  if (action === 'orbit') orbitBy(map, start, point.x - origin.x, point.y - origin.y);
  else if (action === 'zoom') zoomBy(map, start, point.y - origin.y);
  else panBy(map, point.x - last.x, point.y - last.y);
  drag.last = point;
}

export interface NavMapHost extends NavMap {
  dragRotate: { disable(): void };
  getCanvasContainer(): HTMLElement;
}

const attached = new WeakMap<object, () => void>();

export function attachRhinoNav(map: NavMapHost, win: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> = window): () => void {
  const existing = attached.get(map);
  if (existing) return existing;

  const container = map.getCanvasContainer();
  map.dragRotate.disable();

  let drag: NavDrag | null = null;

  const local = (e: MouseEvent): Px => {
    const r = container.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onContextMenu = (e: Event) => e.preventDefault();
  const onDown = (ev: Event) => {
    const e = ev as MouseEvent;
    const action = navAction(e);
    if (!action) return;
    e.preventDefault();
    const p = local(e);
    drag = { action, start: beginDrag(map, p), origin: p, last: p };
  };
  const onMove = (ev: Event) => {
    if (!drag) return;
    const e = ev as MouseEvent;
    // Do not treat a missing or 0 buttons mask as mouseup: Playwright and some
    // mid-drag events omit it, which previously aborted the gesture (Kelvin t802u).
    const p = local(e);
    drag = retargetNavDrag(map, drag, navMode(e), p);
    applyNavMove(map, drag, p);
  };
  const onUp = (ev: Event) => {
    if ((ev as MouseEvent).button === RIGHT_BUTTON) drag = null;
  };
  const onKey = (ev: Event) => {
    if (!drag) return;
    const e = ev as KeyboardEvent;
    if (e.repeat || (e.key !== 'Shift' && e.key !== 'Control')) return;
    drag = retargetNavDrag(map, drag, navMode(e), drag.last);
  };
  const onBlur = () => {
    drag = null;
  };

  container.addEventListener('contextmenu', onContextMenu);
  container.addEventListener('mousedown', onDown);
  win.addEventListener('mousemove', onMove);
  win.addEventListener('mouseup', onUp);
  win.addEventListener('keydown', onKey);
  win.addEventListener('keyup', onKey);
  win.addEventListener('blur', onBlur);

  const detach = () => {
    container.removeEventListener('contextmenu', onContextMenu);
    container.removeEventListener('mousedown', onDown);
    win.removeEventListener('mousemove', onMove);
    win.removeEventListener('mouseup', onUp);
    win.removeEventListener('keydown', onKey);
    win.removeEventListener('keyup', onKey);
    win.removeEventListener('blur', onBlur);
    drag = null;
    attached.delete(map);
  };
  attached.set(map, detach);
  return detach;
}
