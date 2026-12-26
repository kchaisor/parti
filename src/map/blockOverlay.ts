import type { Map as MapLibreMap } from 'maplibre-gl';
import { blockAt, cutsFromLine, frontAt, visibleCuts, type BlockView, type NewCut } from '../lib/sketch/blocks';
import { heightsOf, topOf } from '../lib/sketch/floors';
import { tiersIn, type Closed, type SketchState } from '../lib/sketch/state';
import type { Tier } from '../lib/sketch/stepBacks';
import type { Position } from '../lib/geo';
import { insideRing } from '../lib/sketch/clip';
import { SKETCH_COLOURS, SKETCH_STYLE } from '../theme';
import { mapCamera } from './mapCamera';
import { isPlanPitch } from './mass';

export const BLOCK_CUTS_TESTID = 'block-cuts';
const SVG = 'http://www.w3.org/2000/svg';

interface Px {
  x: number;
  y: number;
}

const overlays = new WeakMap<MapLibreMap, { svg: SVGSVGElement; cuts: SVGPathElement; preview: SVGPathElement; drawn: SVGPathElement }>();

export function blockView(map: MapLibreMap, s: Closed): BlockView | null {
  const view = mapCamera(map);
  return view && { cam: view.cam, ...view.local, heights: heightsOf(s), flat: isPlanPitch(map.getPitch()) };
}

/** The building as shown, cut off above `top` floors. */
export const shownTiers = (s: Closed, top = Infinity): Tier[] => tiersIn(s).flatMap((t) => (t.from <= top ? [{ ...t, storeys: Math.min(t.storeys, top) }] : []));

/** The block at this pixel, or null off the building. */
export function pickBlock(map: MapLibreMap, s: Closed, at: Px, top?: number): string | null {
  const view = blockView(map, s);
  return view && blockAt(shownTiers(s, top), at, view);
}

/** The cuts a line drawn between two pixels would make. */
export function cutsBetween(map: MapLibreMap, s: Closed, from: Px, to: Px): NewCut[] {
  const view = blockView(map, s);
  return view ? cutsFromLine(tiersIn(s), from, to, view) : [];
}

function overlayFor(map: MapLibreMap) {
  const made = overlays.get(map);
  if (made) return made;
  const svg = document.createElementNS(SVG, 'svg');
  svg.dataset.testid = BLOCK_CUTS_TESTID;
  Object.assign(svg.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', overflow: 'visible', pointerEvents: 'none' });
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke-linecap', 'round');
  const path = (colour: string, width: number, dash = '') => {
    const el = document.createElementNS(SVG, 'path');
    el.setAttribute('stroke', colour);
    el.setAttribute('stroke-width', String(width));
    if (dash) el.setAttribute('stroke-dasharray', dash);
    svg.append(el);
    return el;
  };
  const overlay = {
    svg,
    cuts: path(SKETCH_COLOURS.confirmedLine, SKETCH_STYLE.lineWidth),
    drawn: path(SKETCH_COLOURS.line, 1.5, '4 5'),
    preview: path(SKETCH_COLOURS.line, 3),
  };
  overlays.set(map, overlay);
  map.getContainer().querySelector('.maplibregl-canvas-container')?.after(svg);
  return overlay;
}

const pathOf = (lines: Px[][]) => lines.map((l) => `M${l.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L')}`).join('');

/** Draws the lines between blocks on the roofs. */
export function syncBlockCuts(map: MapLibreMap, s: SketchState, hidden = false): void {
  const view = !hidden && s.kind === 'closed' && s.split ? blockView(map, s) : null;
  if (s.kind !== 'closed' || !s.split || !view) {
    overlays.get(map)?.cuts.setAttribute('d', '');
    return;
  }
  overlayFor(map).cuts.setAttribute('d', pathOf(visibleCuts(s.ring, s.split, view, tiersIn(s))));
}

/** While a cut is being drawn: the drawn line, and the cuts it would make. */
export function showCutPreview(map: MapLibreMap, s: Closed, line: [Px, Px] | null): void {
  const { preview, drawn } = overlayFor(map);
  const view = line && blockView(map, s);
  if (!line || !view) {
    preview.setAttribute('d', '');
    drawn.setAttribute('d', '');
    return;
  }
  drawn.setAttribute('d', pathOf([line]));
  const blocks = tiersIn(s);
  const lines = cutsFromLine(blocks, line[0], line[1], view).map(({ path, cut }) => {
    const storeys = Math.max(0, ...blocks.filter((b) => b.path === path).map((b) => b.storeys));
    return cut.map((p) => view.cam.project([...view.project(p), view.flat ? 0 : topOf(view.heights, storeys)]));
  });
  preview.setAttribute('d', pathOf(lines));
}

export function removeBlockOverlay(map: MapLibreMap): void {
  overlays.get(map)?.svg.remove();
  overlays.delete(map);
}

/** Whether the building stands in front of this spot on the ground outside it. */
export const hiddenOnGround = (map: MapLibreMap, s: Closed, at: Px, top?: number): boolean => pickBlock(map, s, at, top) !== null;

export interface RoofPoint {
  px: Px;
  height: number;
  /** A taller block stands in front. */
  behind: boolean;
}

/** Where a point on the plan is drawn, on top of the highest floor over it. */
export function roofPoint(map: MapLibreMap, s: Closed, at: Position, top?: number): RoofPoint | null {
  const view = blockView(map, s);
  if (!view) return null;
  const tiers = shownTiers(s, top);
  const p = view.project(at);
  const own = tiers.filter((t) => insideRing(p, t.ring.map(view.project))).reduce<Tier | null>((a, b) => (a && a.storeys >= b.storeys ? a : b), null) ?? tiers[0];
  const height = view.flat ? 0 : topOf(view.heights, own.storeys);
  const px = view.cam.project([...p, height]);
  const front = frontAt(tiers, px, view);
  return { px, height, behind: front !== null && front !== own };
}

/** The point on the plan drawn at this pixel, at this height. */
export function fromRoof(map: MapLibreMap, s: Closed, px: Px, height: number): Position | null {
  const view = blockView(map, s);
  const p = view?.cam.atHeight(px, height);
  return view && p ? view.unproject(p) : null;
}

/** The point on the plan of the block at this pixel. */
export function planPoint(map: MapLibreMap, s: Closed, px: Px, top?: number): Position | null {
  const view = blockView(map, s);
  const tier = view && frontAt(shownTiers(s, top), px, view);
  return tier ? fromRoof(map, s, px, view.flat ? 0 : topOf(view.heights, tier.storeys)) : null;
}
