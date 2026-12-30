import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { topOf } from '../lib/sketch/floors';
import { openingCorners, openingFrame, openingName, openingOver, openingSize, type Opening } from '../lib/sketch/openings';
import { isSplit, type Cut, type Split } from '../lib/sketch/blocks';
import { solidTiersIn, type Closed, type SketchState } from '../lib/sketch/state';
import { insideRing } from '../lib/sketch/clip';
import { SKETCH_COLOURS } from '../theme';
import { blockView, fromRoof } from './blockOverlay';

const SVG = 'http://www.w3.org/2000/svg';
export const OPENINGS_TESTID = 'opening-shapes';
type Px = { x: number; y: number };

const overlays = new WeakMap<MapLibreMap, SVGSVGElement>();
function overlayFor(map: MapLibreMap): SVGSVGElement {
  const made = overlays.get(map);
  if (made) return made;
  const svg = document.createElementNS(SVG, 'svg');
  svg.dataset.testid = OPENINGS_TESTID;
  Object.assign(svg.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', overflow: 'visible', pointerEvents: 'none' });
  overlays.set(map, svg);
  map.getContainer().querySelector('.maplibregl-canvas-container')?.after(svg);
  return svg;
}

/** The cuts of a split building, which openings line up with. */
export const cutLines = (split: Split | undefined): Cut[] => (isSplit(split) ? [split.cut, ...cutLines(split.left), ...cutLines(split.right)] : []);

/** How high the roof is over a point, as if no opening were cut there. -1 off the building. */
function roofM(map: MapLibreMap, s: Closed, at: Position): number {
  const view = blockView(map, s);
  if (!view) return -1;
  const p = view.project(at);
  const over = solidTiersIn(s).filter((t) => insideRing(p, t.ring.map(view.project)));
  return over.length ? (view.flat ? 0 : topOf(view.heights, Math.max(...over.map((t) => t.storeys)))) : -1;
}

/** The roof an opening is cut through: the highest at its corners. */
function openingTopM(map: MapLibreMap, s: Closed, opening: Opening): number {
  const { into, back } = openingFrame(s.ring);
  const corners = openingCorners(s.ring, opening).map(into);
  const mid = [0, 1].map((k) => corners.reduce((sum, p) => sum + p[k], 0) / 4);
  return Math.max(0, ...corners.map((p) => roofM(map, s, back([p[0] + (mid[0] - p[0]) * 0.02, p[1] + (mid[1] - p[1]) * 0.02]))));
}

/** The point on the roof at this pixel, with how high it is. Openings count as roof. null off the building. */
export function roofSpot(map: MapLibreMap, s: Closed, px: Px): { at: Position; heightM: number } | null {
  const view = blockView(map, s);
  if (!view) return null;
  const heights = [...new Set(solidTiersIn(s).map((t) => (view.flat ? 0 : topOf(view.heights, t.storeys))))].sort((a, b) => b - a);
  for (const heightM of heights) {
    const at = fromRoof(map, s, px, heightM);
    if (at && Math.abs(roofM(map, s, at) - heightM) < 0.01) return { at, heightM };
  }
  return null;
}

/** The opening at this pixel, by its place, or null. */
export function pickOpening(map: MapLibreMap, s: Closed, px: Px): number | null {
  const i = (s.openings ?? []).findIndex((o) => {
    const at = fromRoof(map, s, px, openingTopM(map, s, o));
    return at !== null && openingOver(s.ring, [o], at) === 0;
  });
  return i < 0 ? null : i;
}

/** The point at this pixel, level with the roof round an opening. */
export function openingSpot(map: MapLibreMap, s: Closed, opening: Opening, px: Px): { at: Position; heightM: number } | null {
  const heightM = openingTopM(map, s, opening);
  const at = fromRoof(map, s, px, heightM);
  return at && { at, heightM };
}

/** Outlines the courtyards and notches while they are being drawn. `preview` is the one under the pointer, in place of `instead`. */
export function syncOpenings(map: MapLibreMap, s: SketchState, preview: Opening | null = null, instead: number | null = null): void {
  if (s.kind !== 'closed' || !s.opening) {
    overlays.get(map)?.replaceChildren();
    return;
  }
  const view = blockView(map, s);
  if (!view) return;
  const shown = [...(s.openings ?? []).flatMap((o, i) => (i === instead ? [] : [{ o, i, live: i === s.selectedOpening && !preview }])), ...(preview ? [{ o: preview, i: instead ?? (s.openings?.length ?? 0), live: true }] : [])];
  overlayFor(map).replaceChildren(
    ...shown.flatMap(({ o, i, live }) => {
      const heightM = openingTopM(map, s, o);
      const px = openingCorners(s.ring, o).map((p) => view.cam.project([...view.project(p), heightM]));
      const { alongM, acrossM } = openingSize(s.ring, o);
      const shape = document.createElementNS(SVG, 'path');
      shape.setAttribute('d', `M${px.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L')}Z`);
      shape.setAttribute('fill', SKETCH_COLOURS.line);
      shape.setAttribute('fill-opacity', live ? '0.28' : '0.1');
      shape.setAttribute('stroke', SKETCH_COLOURS.line);
      shape.setAttribute('stroke-width', live ? '3' : '1.5');
      const [x, y] = [px.reduce((n, p) => n + p.x, 0) / 4, px.reduce((n, p) => n + p.y, 0) / 4];
      const labels = [openingName(o, i), `${alongM.toFixed(1)} × ${acrossM.toFixed(1)} m`].map((line, k) => {
        const text = document.createElementNS(SVG, 'text');
        text.setAttribute('x', x.toFixed(1));
        text.setAttribute('y', (y - 2 + k * 14).toFixed(1));
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('font-size', '12');
        text.setAttribute('font-weight', k ? '400' : '600');
        text.setAttribute('stroke', SKETCH_COLOURS.labelHalo);
        text.setAttribute('stroke-width', '3');
        text.setAttribute('paint-order', 'stroke');
        text.textContent = line;
        return text;
      });
      return [shape, ...labels];
    }),
  );
}

export function removeOpenings(map: MapLibreMap): void {
  overlays.get(map)?.remove();
  overlays.delete(map);
}
