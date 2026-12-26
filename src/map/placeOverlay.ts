import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { formatEdgeM, formatHingeAngle } from '../lib/sketch/edgeLabels';
import { localProjector } from '../lib/sketch/projection';
import { centreOf, mainAngleDeg, nearestGap } from '../lib/sketch/placing';
import { othersOf, type SketchState } from '../lib/sketch/state';
import { TOUCH_HIT_RADIUS_PX } from '../lib/sketch/tolerances';
import { EDGE_HIGHLIGHT_COLOURS, SKETCH_COLOURS } from '../theme';

export const TURN_HANDLE_TESTID = 'turn-handle';
export const GAP_LINE_TESTID = 'gap-line';
const SVG = 'http://www.w3.org/2000/svg';
const HANDLE_OUT_PX = 40;
const HANDLE_RADIUS_PX = 14;

interface Px {
  x: number;
  y: number;
}
type Closed = Extract<SketchState, { kind: 'closed' }>;

const overlays = new WeakMap<MapLibreMap, SVGSVGElement>();

/** The round handle on the side of the building nearest the viewer. It keeps to that side while turning. */
export function turnHandle(map: MapLibreMap, s: Closed): { from: Px; at: Px } {
  const spot = (ring: Position[], deg: number) => {
    const { project, unproject } = localProjector(centreOf(ring));
    const u = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
    const reach = Math.max(...ring.map(project).map((p) => p[0] * u[0] + p[1] * u[1]));
    const [c, from] = [map.project(unproject([0, 0])), map.project(unproject([u[0] * reach, u[1] * reach]))];
    const len = Math.hypot(from.x - c.x, from.y - c.y) || 1;
    return { from: { x: from.x, y: from.y }, at: { x: from.x + ((from.x - c.x) / len) * HANDLE_OUT_PX, y: from.y + ((from.y - c.y) / len) * HANDLE_OUT_PX } };
  };
  const start = s.drag?.from.ring ?? s.ring;
  const main = mainAngleDeg(start);
  const side = [0, 90, 180, 270].reduce((best, deg) => (spot(start, main + deg).at.y > spot(start, main + best).at.y + 0.5 ? deg : best));
  return spot(s.ring, main + side + (s.drag?.turnDeg ?? 0));
}

export const onTurnHandle = (map: MapLibreMap, s: Closed, at: Px): boolean => {
  const h = turnHandle(map, s).at;
  return Math.hypot(h.x - at.x, h.y - at.y) <= TOUCH_HIT_RADIUS_PX;
};

function shape(name: string, attributes: Record<string, string | number>, text?: string): SVGElement {
  const el = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, String(value));
  if (text !== undefined) el.textContent = text;
  return el;
}

function pill(at: Px, text: string, colour: string): SVGElement[] {
  const width = text.length * 7 + 14;
  return [
    shape('rect', { x: at.x - width / 2, y: at.y - 11, width, height: 22, rx: 11, fill: colour }),
    shape('text', { x: at.x, y: at.y + 4.5, 'text-anchor': 'middle', 'font-family': 'system-ui, sans-serif', 'font-size': 13, 'font-weight': 600, fill: EDGE_HIGHLIGHT_COLOURS.pillText }, text),
  ];
}

/** While a building is being placed: its turning handle, and the clear distance to the nearest other building. */
export function syncPlacing(map: MapLibreMap, state: SketchState): void {
  const s = state.kind === 'closed' && state.placing ? state : null;
  if (!s) {
    overlays.get(map)?.replaceChildren();
    return;
  }
  let svg = overlays.get(map);
  if (!svg) {
    svg = document.createElementNS(SVG, 'svg');
    Object.assign(svg.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', overflow: 'visible', pointerEvents: 'none' });
    overlays.set(map, svg);
    map.getContainer().querySelector('.maplibregl-canvas-container')?.after(svg);
  }
  const colour = s.drag?.held ? EDGE_HIGHLIGHT_COLOURS.clamped : EDGE_HIGHLIGHT_COLOURS.selected;
  const parts: SVGElement[] = [];
  const gap = nearestGap(s.ring, othersOf(s).map((b) => b.ring));
  if (gap && gap.m > 0) {
    const [a, b] = [map.project(gap.from), map.project(gap.to)];
    const line = { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
    parts.push(
      shape('line', { ...line, stroke: SKETCH_COLOURS.casing, 'stroke-width': 5, 'stroke-linecap': 'round' }),
      shape('line', { ...line, stroke: colour, 'stroke-width': 2, 'data-testid': GAP_LINE_TESTID }),
      ...pill({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, formatEdgeM(gap.m), colour),
    );
  }
  const { from, at } = turnHandle(map, s);
  const { x, y } = at;
  parts.push(
    shape('line', { x1: from.x, y1: from.y, x2: x, y2: y, stroke: colour, 'stroke-width': 2 }),
    shape('circle', { cx: x, cy: y, r: HANDLE_RADIUS_PX, fill: EDGE_HIGHLIGHT_COLOURS.handleFill, stroke: colour, 'stroke-width': 2, 'data-testid': TURN_HANDLE_TESTID }),
    shape('path', { d: `M${x + 5} ${y - 4}A6.5 6.5 0 1 0 ${x + 6.5} ${y + 1}M${x + 6} ${y - 8}V${y - 3.5}H${x + 1.5}`, fill: 'none', stroke: colour, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
  );
  if (s.drag?.kind === 'turn') parts.push(...pill({ x, y: y + 30 }, formatHingeAngle(s.drag.turnDeg), colour));
  svg.replaceChildren(...parts);
}

export function removePlacing(map: MapLibreMap): void {
  overlays.get(map)?.remove();
  overlays.delete(map);
}
