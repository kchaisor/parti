import type { Map as MapLibreMap } from 'maplibre-gl';
import { blockAt, cutsFromLine, frontAt, hitAt, roofOf, visibleCuts, type BlockView, type NewCut } from '../lib/sketch/blocks';
import { heightsOf } from '../lib/sketch/floors';
import { footingOf } from '../lib/ground';
import { levelRing } from '../lib/sketch/levels';
import { buildingsOf, othersOf, solidTiersIn, tiersIn, type Building, type Closed, type Form, type SketchState } from '../lib/sketch/state';
import type { Tier } from '../lib/sketch/stepBacks';
import type { Position } from '../lib/geo';
import { insideRing } from '../lib/sketch/clip';
import { SKETCH_COLOURS, SKETCH_STYLE } from '../theme';
import { baseOf, groundOn } from './groundLayer';
import { mapCamera } from './mapCamera';
import { isPlanPitch } from './mass';

export const BLOCK_CUTS_TESTID = 'block-cuts';
const SVG = 'http://www.w3.org/2000/svg';

interface Px {
  x: number;
  y: number;
}

const overlays = new WeakMap<MapLibreMap, { svg: SVGSVGElement; cuts: SVGPathElement; preview: SVGPathElement; drawn: SVGPathElement }>();

export function blockView(map: MapLibreMap, s: Form): BlockView | null {
  const view = mapCamera(map, baseOf(map, s.ring));
  return view && { cam: view.cam, ...view.local, heights: heightsOf(s), flat: isPlanPitch(map.getPitch()) };
}

/** Puts each tier on its block's own level, where the building steps down shaped ground. */
function onLevels(map: MapLibreMap, s: Form, tiers: Tier[]): Tier[] {
  const ground = groundOn(map);
  if (!ground || !s.stepped) return tiers;
  const { floorM } = footingOf(ground, s.ring);
  return tiers.map((t) => ({ ...t, upM: footingOf(ground, levelRing(s, t.path)).floorM - floorM }));
}

/** The building with no courtyards or notches, each block on its own level. */
export const solidTiersOn = (map: MapLibreMap, s: Form): Tier[] => onLevels(map, s, solidTiersIn(s));

/** The building as shown, cut off above `top` floors. */
export const shownTiers = (map: MapLibreMap, s: Form, top = Infinity): Tier[] => onLevels(map, s, tiersIn(s)).flatMap((t) => (t.from <= top ? [{ ...t, storeys: Math.min(t.storeys, top) }] : []));

/** The block at this pixel, or null off the building. */
export function pickBlock(map: MapLibreMap, s: Closed, at: Px, top?: number): string | null {
  const view = blockView(map, s);
  return view && blockAt(shownTiers(map, s, top), at, view);
}

/** How high each building is met at a pixel, on the map's own scale, or null where it isn't. */
function heightsAt(map: MapLibreMap, buildings: Form[], top?: number): (px: Px) => (number | null)[] {
  const shown = buildings.flatMap((b) => {
    const view = blockView(map, b);
    return view ? [{ view, blocks: shownTiers(map, b, top), baseM: baseOf(map, b.ring) }] : [];
  });
  return (px) =>
    shown.map(({ view, blocks, baseM }) => {
      const hit = hitAt(blocks, px, view);
      return hit && baseM + hit.height;
    });
}

/** The building seen at this pixel, by its place in buildingsOf, or null on open ground. */
export function pickBuilding(map: MapLibreMap, s: SketchState, at: Px, top?: number): number | null {
  // On one sight line, the higher point is the nearer one.
  const heights = heightsAt(map, buildingsOf(s), top)(at);
  const nearest = Math.max(...heights.map((h) => h ?? -Infinity));
  return Number.isFinite(nearest) ? heights.indexOf(nearest) : null;
}

const NEARER_M = 0.05;

/** Tells whether one of these buildings stands in front of a spot this high on building `s`, drawn at this pixel. */
export function hiddenBy(map: MapLibreMap, s: Form, buildings: Form[], top?: number): (px: Px, heightM: number) => boolean {
  if (!buildings.length) return () => false;
  const heights = heightsAt(map, buildings, top);
  const baseM = baseOf(map, s.ring);
  return (px, heightM) => heights(px).some((h) => h !== null && h > baseM + heightM + NEARER_M);
}

/** The cuts a line drawn between two pixels would make. */
export function cutsBetween(map: MapLibreMap, s: Closed, from: Px, to: Px): NewCut[] {
  const view = blockView(map, s);
  return view ? cutsFromLine(solidTiersOn(map, s), from, to, view) : [];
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

/** Draws the lines between blocks on the roofs. From the side the roofs have their own edges, except while a cut is drawn. */
export function syncBlockCuts(map: MapLibreMap, s: SketchState, hidden = false): void {
  const covered = hidden || (s.kind === 'closed' && !s.splitting && !isPlanPitch(map.getPitch()));
  const view = !covered && s.kind === 'closed' && s.split ? blockView(map, s) : null;
  if (s.kind !== 'closed' || !s.split || !view) {
    overlays.get(map)?.cuts.setAttribute('d', '');
    return;
  }
  overlayFor(map).cuts.setAttribute('d', pathOf(visibleCuts(s.ring, s.split, view, shownTiers(map, s), hiddenBy(map, s, othersOf(s)))));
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
  const blocks = solidTiersOn(map, s);
  const lines = cutsFromLine(blocks, line[0], line[1], view).map(({ path, cut }) => {
    const roof = Math.max(...blocks.filter((b) => b.path === path).map((b) => roofOf(view, b)));
    return cut.map((p) => view.cam.project([...view.project(p), roof]));
  });
  preview.setAttribute('d', pathOf(lines));
}

export function removeBlockOverlay(map: MapLibreMap): void {
  overlays.get(map)?.svg.remove();
  overlays.delete(map);
}

/** Whether a building stands in front of this spot on the ground outside it. */
export const hiddenOnGround = (map: MapLibreMap, s: Closed, at: Px, top?: number): boolean => pickBuilding(map, s, at, top) !== null;

export interface RoofPoint {
  px: Px;
  height: number;
  /** A taller block or another building stands in front. */
  behind: boolean;
}

/** Where a point on the plan is drawn, on top of the highest floor over it. */
export function roofPoint(map: MapLibreMap, s: Form & { others?: Building[] }, at: Position, top?: number): RoofPoint | null {
  const view = blockView(map, s);
  if (!view) return null;
  const tiers = shownTiers(map, s, top);
  const p = view.project(at);
  const own = tiers.filter((t) => insideRing(p, t.ring.map(view.project))).reduce<Tier | null>((a, b) => (a && a.storeys >= b.storeys ? a : b), null) ?? tiers[0];
  const height = roofOf(view, own);
  const px = view.cam.project([...p, height]);
  const front = frontAt(tiers, px, view);
  return { px, height, behind: (front !== null && front !== own) || hiddenBy(map, s, s.others ?? [], top)(px, height) };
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
  const tier = view && frontAt(shownTiers(map, s, top), px, view);
  return tier ? fromRoof(map, s, px, roofOf(view, tier)) : null;
}
