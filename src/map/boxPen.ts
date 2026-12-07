import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { cameraOf } from '../lib/sketch/boxCamera';
import type { BoxView, PenSample, PenStroke, ScreenPx } from '../lib/sketch/boxSketch';
import { BOX_MIN_PITCH_DEG, SKETCH3D_MAX_JUMP_PX } from '../lib/sketch/tolerances';
import { BOX_STYLE, NOTICE_COLOURS } from '../theme';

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

interface Contact {
  buttons?: number;
  pointerType?: string;
  pressure?: number;
}

export interface PenEvent extends ClientPoint, Contact {
  getCoalescedEvents?: () => (ClientPoint & Contact)[];
}

export const tipDown = (e: Contact): boolean =>
  (e.buttons === undefined || (e.buttons & 1) === 1) && !(e.pointerType === 'pen' && e.pressure === 0);

export function pointerPoints(e: PenEvent, rect: { left: number; top: number }): ScreenPx[] {
  const coalesced = e.getCoalescedEvents?.() ?? [];
  return (coalesced.length ? coalesced : [e]).filter(tipDown).map((p) => ({ x: p.clientX - rect.left, y: p.clientY - rect.top }));
}

export const sketchTouchAction = (drawsByDrag: boolean): string => (drawsByDrag ? 'none' : '');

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


export const jumpBreaks = (from: ScreenPx | null, to: ScreenPx): boolean => !!from && Math.hypot(to.x - from.x, to.y - from.y) > SKETCH3D_MAX_JUMP_PX;

const PEN_DEBUG_LINES = 16;
const PEN_DEBUG_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture', 'pointerleave', 'mousedown', 'mouseup'] as const;

export function penDebugLine(e: { type: string; pointerType?: string; pointerId?: number; buttons?: number; pressure?: number }): string {
  return [e.type, e.pointerType ?? 'mouse', `id ${e.pointerId ?? '-'}`, `buttons ${e.buttons ?? '-'}`, `pressure ${e.pressure === undefined ? '-' : e.pressure.toFixed(2)}`].join(' · ');
}

export function attachPenDebug(doc: Document, win: Window): () => void {
  const box = doc.createElement('pre');
  box.dataset.testid = 'pen-debug';
  Object.assign(box.style, { position: 'fixed', right: '8px', bottom: '40px', margin: '0', padding: '8px 12px', font: '11px/1.4 monospace', color: NOTICE_COLOURS.text, background: NOTICE_COLOURS.background, borderLeft: `3px solid ${NOTICE_COLOURS.bar}`, pointerEvents: 'none', zIndex: '10' });
  doc.body.append(box);
  const lines: string[] = [];
  let lastMove = '';
  const log = (e: Event) => {
    const line = penDebugLine(e as PointerEvent);
    if (e.type === 'pointermove' && line === lastMove) return;
    if (e.type === 'pointermove') lastMove = line;
    lines.push(line);
    if (lines.length > PEN_DEBUG_LINES) lines.shift();
    box.textContent = lines.join('\n');
  };
  for (const t of PEN_DEBUG_EVENTS) win.addEventListener(t, log, true);
  return () => {
    for (const t of PEN_DEBUG_EVENTS) win.removeEventListener(t, log, true);
    box.remove();
  };
}
