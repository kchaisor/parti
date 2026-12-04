import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { SNAP_MARK_TEXT, type OrthoKind } from '../lib/sketch/orthoSnap';
import { SKETCH_COLOURS, SKETCH_STYLE } from '../theme';

export const SNAP_PILL_TESTID = 'snap-pill';

const pills = new WeakMap<MapLibreMap, HTMLElement>();

function createPill(): HTMLElement {
  const el = document.createElement('div');
  el.dataset.testid = SNAP_PILL_TESTID;
  Object.assign(el.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    pointerEvents: 'none',
    whiteSpace: 'nowrap',
    padding: SKETCH_STYLE.snapPillPadding,
    borderRadius: SKETCH_STYLE.snapPillRadius,
    background: SKETCH_COLOURS.snapPillBackground,
    color: SKETCH_COLOURS.snapPillText,
    font: `${SKETCH_STYLE.snapPillWeight} ${SKETCH_STYLE.snapPillTextPx}px/1.2 system-ui, sans-serif`,
  });
  return el;
}

export function showSnapPill(map: MapLibreMap, at: Position, kind: OrthoKind): void {
  let el = pills.get(map);
  if (!el) {
    el = createPill();
    pills.set(map, el);
    map.getCanvasContainer().appendChild(el);
  }
  const p = map.project(at);
  const { x, y } = SKETCH_STYLE.snapPillOffsetPx;
  el.textContent = SNAP_MARK_TEXT[kind];
  el.style.transform = `translate(${p.x + x}px, ${p.y + y}px) translateY(-100%)`;
}

export function removeSnapPill(map: MapLibreMap): void {
  pills.get(map)?.remove();
  pills.delete(map);
}
