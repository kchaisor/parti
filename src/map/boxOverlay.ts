import type { Map as MapLibreMap } from 'maplibre-gl';
import { formatUprightPill, type ScreenPx } from '../lib/sketch/boxSketch';
import { BOX_COLOURS, BOX_STYLE, EDGE_HIGHLIGHT_COLOURS } from '../theme';
import { pill } from './edgeOverlay';

export const UPRIGHT_STROKE_TESTID = 'upright-stroke';
export const UPRIGHT_HEIGHT_TESTID = 'upright-height';

const SVG_NS = 'http://www.w3.org/2000/svg';

interface Parts {
  svg: SVGSVGElement;
  casing: SVGPolylineElement;
  line: SVGPolylineElement;
  earlier: SVGPathElement;
  pill: HTMLElement;
}

const overlays = new WeakMap<MapLibreMap, Parts>();

function polyline(width: number, stroke: string): SVGPolylineElement {
  const el = document.createElementNS(SVG_NS, 'polyline');
  el.setAttribute('fill', 'none');
  el.setAttribute('stroke', stroke);
  el.setAttribute('stroke-width', String(width));
  el.setAttribute('stroke-linecap', 'round');
  el.setAttribute('stroke-linejoin', 'round');
  return el;
}

function create(map: MapLibreMap): Parts {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.dataset.testid = UPRIGHT_STROKE_TESTID;
  Object.assign(svg.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible' });
  const casing = polyline(BOX_STYLE.uprightCasingWidth, BOX_COLOURS.uprightCasing);
  const line = polyline(BOX_STYLE.uprightWidth, BOX_COLOURS.uprightLine);
  const earlier = document.createElementNS(SVG_NS, 'path');
  for (const [k, v] of Object.entries({ fill: 'none', stroke: BOX_COLOURS.uprightLine, 'stroke-width': String(BOX_STYLE.uprightWidth), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) earlier.setAttribute(k, v);
  svg.append(earlier, casing, line);
  const heightPill = pill(UPRIGHT_HEIGHT_TESTID, BOX_COLOURS.heightPillBackground);
  heightPill.style.color = EDGE_HIGHLIGHT_COLOURS.pillText;
  heightPill.style.display = 'none';
  const container = map.getCanvasContainer();
  container.append(svg, heightPill);
  return { svg, casing, line, earlier, pill: heightPill };
}

export function showUpright(map: MapLibreMap, stroke: ScreenPx[], heightM: number | null, earlier: ScreenPx[][] = []): void {
  let parts = overlays.get(map);
  if (!parts) {
    parts = create(map);
    overlays.set(map, parts);
  }
  const points = stroke.map((p) => `${p.x},${p.y}`).join(' ');
  parts.casing.setAttribute('points', points);
  parts.line.setAttribute('points', points);
  parts.earlier.setAttribute('d', earlier.filter((s) => s.length).map((s) => `M${s.map((p) => `${p.x},${p.y}`).join('L')}`).join(''));
  const top = stroke[stroke.length - 1];
  if (heightM === null || !top) {
    parts.pill.style.display = 'none';
    return;
  }
  const { x, y } = BOX_STYLE.heightPillOffsetPx;
  parts.pill.textContent = formatUprightPill(heightM);
  parts.pill.style.display = '';
  parts.pill.style.transform = `translate(${top.x + x}px, ${top.y + y}px) translateY(-100%)`;
}

export function hideUpright(map: MapLibreMap): void {
  const parts = overlays.get(map);
  if (!parts) return;
  parts.svg.remove();
  parts.pill.remove();
  overlays.delete(map);
}
