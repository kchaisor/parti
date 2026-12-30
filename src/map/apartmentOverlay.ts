import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { STAIR, homeSize, premisesSize } from '../lib/sketch/apartmentRules';
import type { FloorPlan, Home } from '../lib/sketch/apartments';
import { frontAt, roofOf, topOfBlock } from '../lib/sketch/blocks';
import { insideRing } from '../lib/sketch/clip';
import { formatEdgeM } from '../lib/sketch/edgeLabels';
import type { Front } from '../lib/sketch/fronts';
import type { Metres } from '../lib/sketch/projection';
import { climbsFrom } from '../lib/sketch/coreHeads';
import { floorHeight, heightsOf } from '../lib/sketch/floors';
import { inStair, stairDrawing, stepsFor } from '../lib/sketch/stairSteps';
import type { Form } from '../lib/sketch/state';
import { PLAN_COLOURS } from '../theme';
import { isPlanPitch } from './mass';
import { blockView, hiddenBy, roofPoint, shownTiers } from './blockOverlay';

export const APARTMENTS_TESTID = 'apartment-lines';
const SVG = 'http://www.w3.org/2000/svg';
const MIN_SAMPLES = 10;
/** Stairs are drawn in many short lines, so each needs few looks at what hides it. */
const STAIR_SAMPLES = 2;
/** Closer than this, treads run together, so only every second, third or fourth is drawn. */
const MIN_TREAD_PX = 2.5;
const MAX_TREAD_STRIDE = 4;
const MIN_ARROWS_PX = 22;
const MIN_STAIR_TEXT_PX = 44;
/** Room for the words on the landing, beside the door. */
const MIN_STAIR_LENGTH_PX = 60;
const STAIR_TEXT_PX = 8;
const LINE_PX = 13;
const WIDTH_TEXT_PX = 9.5;
/** From the outside wall in to the middle of its width. */
const WIDTH_INSET_PX = 8;
/** A name may move this far from the wall to let the width in. */
const MAX_NUDGE_PX = 10;

interface Px {
  x: number;
  y: number;
}
interface Overlay {
  svg: SVGSVGElement;
  walls: SVGPathElement;
  symbols: SVGPathElement;
  treads: SVGPathElement;
  words: SVGGElement;
  selected: SVGPathElement;
  labels: SVGGElement;
  widths: SVGGElement;
}

const overlays = new WeakMap<MapLibreMap, Overlay>();

function overlayFor(map: MapLibreMap): Overlay {
  const made = overlays.get(map);
  if (made) return made;
  const svg = document.createElementNS(SVG, 'svg');
  svg.dataset.testid = APARTMENTS_TESTID;
  Object.assign(svg.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', overflow: 'visible', pointerEvents: 'none' });
  const path = (colour: string, width: number) => {
    const el = document.createElementNS(SVG, 'path');
    el.setAttribute('fill', 'none');
    el.setAttribute('stroke', colour);
    el.setAttribute('stroke-width', String(width));
    el.setAttribute('stroke-linecap', 'round');
    svg.append(el);
    return el;
  };
  const walls = path(PLAN_COLOURS.line, 1.25);
  const treads = path(PLAN_COLOURS.coreLine, 0.6);
  const symbols = path(PLAN_COLOURS.coreLine, 1);
  const selected = path(PLAN_COLOURS.selected, 3);
  const text = (attributes: Record<string, string>) => {
    const el = document.createElementNS(SVG, 'g');
    for (const [name, value] of Object.entries({ 'text-anchor': 'middle', 'font-family': 'system-ui, sans-serif', ...attributes })) el.setAttribute(name, value);
    svg.append(el);
    return el;
  };
  // Widths are for a second look: smaller and greyer than the names, with no halo.
  const widths = text({ 'font-size': String(WIDTH_TEXT_PX), fill: PLAN_COLOURS.width });
  const words = text({ 'font-size': String(STAIR_TEXT_PX), fill: PLAN_COLOURS.coreLine });
  const labels = text({ 'font-size': '11', fill: PLAN_COLOURS.text, stroke: PLAN_COLOURS.halo, 'stroke-width': '3', 'stroke-linejoin': 'round', 'paint-order': 'stroke' });
  const overlay = { svg, walls, symbols, treads, words, selected, labels, widths };
  overlays.set(map, overlay);
  map.getContainer().querySelector('.maplibregl-canvas-container')?.after(svg);
  return overlay;
}

type Segment = [Position, Position];
const edges = (ring: Position[]): Segment[] => ring.map((p, i) => [p, ring[(i + 1) % ring.length]]);
const between = (a: Position, b: Position, t: number): Position => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** Just inside a room's corner, so it is read as on that room's block. */
const inward = (p: Position, ring: Position[]): Position => between(p, [ring.reduce((n, q) => n + q[0], 0) / ring.length, ring.reduce((n, q) => n + q[1], 0) / ring.length], 0.002);

interface Label {
  at: Px;
  lines: string[];
  /** Turned to run along a corridor. */
  angleDeg?: number;
  /** Shown only with this label. */
  dimension?: WidthLabel;
  /** The outline of the home on screen. */
  ring?: Px[];
  /** Room on screen. */
  width: number;
  height: number;
}

/** The width of a home, written along the inside of its outside wall. */
interface WidthLabel {
  at: Px;
  text: string;
  angleDeg: number;
  /** One pixel away from the wall. */
  inward: Px;
}
interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

const upright = (deg: number) => (deg > 90 ? deg - 180 : deg < -90 ? deg + 180 : deg);
const textPx = (text: string) => text.length * WIDTH_TEXT_PX * 0.56;

/** null when the wall is too short on screen. */
function widthLabel({ wall, widthM }: Front, label: Position, px: (p: Position) => Px): WidthLabel | null {
  const [a, b, inside] = [px(wall[0]), px(wall[1]), px(label)];
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const length = Math.hypot(dx, dy);
  const text = formatEdgeM(widthM);
  if (length < textPx(text) + 10) return null;
  const side = dx * (inside.y - a.y) - dy * (inside.x - a.x) < 0 ? -1 : 1;
  const inward = { x: (-dy * side) / length, y: (dx * side) / length };
  return { at: { x: (a.x + b.x) / 2 + inward.x * WIDTH_INSET_PX, y: (a.y + b.y) / 2 + inward.y * WIDTH_INSET_PX }, inward, text, angleDeg: upright((Math.atan2(dy, dx) * 180) / Math.PI) };
}

const boxAt = ({ x, y }: Px, wide: number, tall: number): Box => ({ x0: x - wide / 2, x1: x + wide / 2, y0: y - tall / 2, y1: y + tall / 2 });
const overlaps = (p: Box, q: Box) => p.x0 < q.x1 && p.x1 > q.x0 && p.y0 < q.y1 && p.y1 > q.y0;
function widthBox({ at, text, angleDeg }: WidthLabel): Box {
  const turn = (angleDeg * Math.PI) / 180;
  const [cos, sin] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))];
  const [w, h] = [textPx(text), WIDTH_TEXT_PX];
  return boxAt(at, w * cos + h * sin, w * sin + h * cos);
}

/** Where a name goes so the width of its home fits too. It stays put when there is no room to move inside the home. */
function clearOf(width: WidthLabel, name: Px, wide: number, tall: number, ring: Px[]): Px {
  const taken = widthBox(width);
  const room = ring.map((p): Metres => [p.x, p.y]);
  for (let by = 0; by <= MAX_NUDGE_PX; by++) {
    const at = { x: name.x + width.inward.x * by, y: name.y + width.inward.y * by };
    const box = boxAt(at, wide, tall);
    if (overlaps(box, taken)) continue;
    return by === 0 || [box.x0, box.x1].every((x) => [box.y0, box.y1].every((y) => insideRing([x, y], room))) ? at : name;
  }
  return name;
}

const LOADING_LABEL = { double: 'Double loaded', single: 'Single loaded' } as const;

/** A building on the lot. Without floors it only hides what is behind it. */
export interface PlannedBuilding {
  form: Form;
  floors: FloorPlan[] | null;
  selectedBlock?: string;
  /** The outline of the picked apartment. */
  picked?: Position[] | null;
}

interface Drawn {
  walls: string;
  symbols: string;
  treads: string;
  words: { at: Px; text: string }[];
}

/** Adds the lines and labels of one building, and returns the outline of its picked apartment or block. */
function drawPlan(map: MapLibreMap, building: PlannedBuilding, buildings: PlannedBuilding[], top: number, paths: Drawn, labels: Label[]): string {
  const { form: s, floors, picked } = building;
  const view = floors && blockView(map, s);
  if (!view) return '';
  const blocks = shownTiers(map, s, top);
  const whole = shownTiers(map, s);
  const heights = heightsOf(s);
  const rings = blocks.map((b) => b.ring.map(view.project));
  const hidden = hiddenBy(map, s, buildings.filter((b) => b !== building).map((b) => b.form), top);
  const lone = blocks.length === 1 && buildings.length === 1;
  /** The highest tier over this spot, or -1. */
  const tops = blocks.map((b) => topOfBlock(view.heights, b));
  const ownerOf = (m: Metres) => rings.reduce((best, r, i) => (insideRing(m, r) && (best < 0 || tops[i] > tops[best]) ? i : best), -1);

  // Blocks of one height on different levels are drawn apart, each on its own roof.
  for (const first of blocks.filter((b, i) => !blocks.slice(0, i).some((o, j) => o.storeys === b.storeys && tops[j] === tops[i]))) {
    const { storeys } = first;
    const level = topOfBlock(view.heights, first);
    const plan = floors.find((f) => storeys >= f.from && storeys <= f.to);
    if (!plan) continue;
    const topM = roofOf(view, first);
    const px = (p: Position) => view.cam.project([...view.project(p), topM]);
    /** On a roof at this height, and not behind a taller block. */
    const seen = (p: Position) => {
      if (lone) return true;
      if (hidden(px(p), topM)) return false;
      const m = view.project(p);
      const near = [m, [m[0] + 0.05, m[1]], [m[0] - 0.05, m[1]], [m[0], m[1] + 0.05], [m[0], m[1] - 0.05]] as Metres[];
      const on = new Set(near.map(ownerOf).filter((i) => i >= 0));
      if (![...on].some((i) => tops[i] === level && blocks[i].storeys === storeys) || [...on].some((i) => tops[i] > level)) return false;
      const front = frontAt(blocks, px(p), view);
      return front === null || [...on].some((i) => blocks[i] === front);
    };
    const lengthM = ([a, b]: Segment) => {
      const [m, n] = [view.project(a), view.project(b)];
      return Math.hypot(n[0] - m[0], n[1] - m[1]);
    };
    const longer = (a: Segment, b: Segment) => (lengthM(a) >= lengthM(b) ? a : b);
    const draw = (segments: Segment[], least = MIN_SAMPLES) =>
      segments
        .map(([a, b]) => {
          if (lone) {
            const [p, q] = [px(a), px(b)];
            return `M${p.x.toFixed(1)} ${p.y.toFixed(1)}L${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
          }
          let d = '';
          let pen = false;
          const samples = Math.max(least, Math.ceil(lengthM([a, b])));
          for (let i = 0; i <= samples; i++) {
            const at = between(a, b, i / samples);
            const shown = seen(at);
            const p = px(at);
            if (shown) d += `${pen ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
            pen = shown;
          }
          return d;
        })
        .join('');
    paths.walls += draw([...plan.homes.map((h) => h.ring), ...plan.premises.map((p) => p.ring), ...plan.corridors, ...plan.lobbies, ...plan.cores.map((c) => c.ring)].flatMap(edges));
    const inPx = (a: Position, b: Position) => {
      const [p, q] = [px(a), px(b)];
      return Math.hypot(q.x - p.x, q.y - p.y);
    };
    for (const c of plan.cores) {
      paths.symbols += draw(c.lifts.flatMap((l) => [...edges(l), [l[0], l[2]] as Segment, [l[1], l[3]] as Segment]));
      const up = climbsFrom(storeys, c.ring, floors, whole) ? stepsFor(floorHeight(heights, storeys)) : null;
      const stair = stairDrawing(up, storeys > 1 ? stepsFor(floorHeight(heights, storeys - 1)) : null, c.doorOn);
      const place = inStair(c.stair);
      const onMap = (lines: typeof stair.treads) => lines.map(([a, b]): Segment => [place(a), place(b)]);
      paths.symbols += draw(onMap(stair.outline), STAIR_SAMPLES);
      const [corner, across, , along] = c.stair;
      if (c.services) {
        const [p, q, , r] = c.services;
        const at = between(p, c.services[2], 0.5);
        const [wide, tall] = [inPx(p, q), inPx(p, r)];
        if (Math.max(wide, tall) >= MIN_STAIR_TEXT_PX && Math.min(wide, tall) >= STAIR_TEXT_PX * 1.5 && seen(at)) paths.words.push({ at: px(at), text: 'Services' });
      }
      const every = Math.ceil(MIN_TREAD_PX / (inPx(corner, along) * (stair.goingM / STAIR.depthM)));
      if (every <= MAX_TREAD_STRIDE) paths.treads += draw(onMap(stair.treads.filter((_, i) => i % every === 0)), STAIR_SAMPLES);
      if (inPx(corner, across) < MIN_ARROWS_PX) continue;
      paths.symbols += draw(onMap(stair.arrows), STAIR_SAMPLES);
      if (inPx(corner, across) < MIN_STAIR_TEXT_PX || inPx(corner, along) < MIN_STAIR_LENGTH_PX) continue;
      for (const { at, text } of stair.labels) if (seen(place(at))) paths.words.push({ at: px(place(at)), text });
    }
    const room = (ring: Position[]) => {
      const p = ring.map(px);
      return { width: Math.max(...p.map((q) => q.x)) - Math.min(...p.map((q) => q.x)), height: Math.max(...p.map((q) => q.y)) - Math.min(...p.map((q) => q.y)) };
    };
    plan.wings.forEach((w, i) => {
      if (w.loading === 'none') return;
      const [p, q, r, t] = plan.corridors[i];
      const [from, to] = longer([between(p, t, 0.5), between(q, r, 0.5)], [between(p, q, 0.5), between(r, t, 0.5)]);
      const at = [0.5, 0.3, 0.7, 0.15, 0.85].map((share) => between(from, to, share)).find(seen);
      if (!at) return;
      const [m, n] = [px(from), px(to)];
      const angle = (Math.atan2(n.y - m.y, n.x - m.x) * 180) / Math.PI;
      labels.push({ at: px(at), lines: [LOADING_LABEL[w.loading]], angleDeg: upright(angle), width: Math.hypot(n.x - m.x, n.y - m.y), height: LINE_PX });
    });
    const dimension = ({ front, label }: Pick<Home, 'front' | 'label'>) => (front && seen(between(between(...front.wall, 0.5), label, 0.1)) ? (widthLabel(front, label, px) ?? undefined) : undefined);
    plan.lobbies.forEach((ring) => {
      const at = between(ring[0], ring[2], 0.5);
      if (seen(at)) labels.push({ at: px(at), lines: ['Lobby'], ...room(ring) });
    });
    plan.stores.forEach((s) => {
      if (seen(s.label)) labels.push({ at: px(s.label), lines: ['Storage', `${Math.round(s.areaM2)} m²`], ...room(s.ring) });
    });
    plan.premises.forEach((p) => {
      if (seen(p.label)) labels.push({ at: px(p.label), lines: [`${p.number}. ${premisesSize(p.kind).short}`, `${Math.round(p.areaM2)} m²`], dimension: dimension(p), ring: p.ring.map(px), ...room(p.ring) });
    });
    plan.homes.forEach((h) => {
      if (seen(h.label)) labels.push({ at: px(h.label), lines: [`${h.number}. ${homeSize(h.kind).short}`, `${Math.round(h.areaM2)} m²${h.kept ? ', locked' : ''}`], dimension: dimension(h), ring: h.ring.map(px), ...room(h.ring) });
    });
  }
  // Tiers are listed from the ground up, so the last is the block's top roof.
  const chosen = s.split ? blocks.filter((b) => b.path === building.selectedBlock).pop() : undefined;
  // Part of a home can lie under the floors above, so its lowest corner gives its height.
  const corners = picked?.flatMap((p) => roofPoint(map, s, inward(p, picked), top) ?? []) ?? [];
  const [shape, height] = corners.length ? [picked!, Math.min(...corners.map((c) => c.height))] : [chosen?.ring ?? [], chosen ? roofOf(view, chosen) : 0];
  const outline = shape.map((p) => view.cam.project([...view.project(p), height]));
  return outline.length ? `M${outline.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L')}Z` : '';
}

/** Draws the plan of the top floor shown on each block: walls, stairs, lifts and labels. With the roof on it only shows from straight above, where there is no form to see. */
export function syncApartments(map: MapLibreMap, buildings: PlannedBuilding[], top: number, roof: boolean): void {
  if (!buildings.some((b) => b.floors) || (roof && !isPlanPitch(map.getPitch()))) {
    const o = overlays.get(map);
    if (o) o.svg.style.display = 'none';
    return;
  }
  const o = overlayFor(map);
  o.svg.style.display = '';
  const paths: Drawn = { walls: '', symbols: '', treads: '', words: [] };
  const labels: Label[] = [];
  const selected = buildings.map((b) => drawPlan(map, b, buildings, top, paths, labels)).join('');
  o.walls.setAttribute('d', paths.walls);
  o.symbols.setAttribute('d', paths.symbols);
  o.treads.setAttribute('d', paths.treads);
  o.words.replaceChildren(
    ...paths.words.map(({ at, text }) => {
      const el = document.createElementNS(SVG, 'text');
      el.setAttribute('x', at.x.toFixed(1));
      el.setAttribute('y', (at.y + STAIR_TEXT_PX * 0.35).toFixed(1));
      el.textContent = text;
      return el;
    }),
  );
  o.selected.setAttribute('d', selected);

  const dimensions: WidthLabel[] = [];
  const placed: Box[] = [];
  o.labels.replaceChildren(
    ...labels.flatMap(({ at: middle, lines, angleDeg, dimension, ring, width, height }) => {
      const wide = Math.max(...lines.map((l) => l.length)) * 6.2;
      const tall = lines.length * LINE_PX;
      if (width < wide || height < tall) return [];
      const at = dimension && ring ? clearOf(dimension, middle, wide, tall, ring) : middle;
      const box = boxAt(at, wide, tall);
      if (angleDeg === undefined && placed.some((p) => overlaps(p, box))) return [];
      if (angleDeg === undefined) placed.push(box);
      if (dimension) dimensions.push(dimension);
      return lines.map((line, i) => {
        const text = document.createElementNS(SVG, 'text');
        text.setAttribute('x', at.x.toFixed(1));
        text.setAttribute('y', (box.y0 + LINE_PX * (i + 0.78)).toFixed(1));
        if (i === 0) text.setAttribute('font-weight', '600');
        if (angleDeg !== undefined) text.setAttribute('transform', `rotate(${angleDeg.toFixed(1)} ${at.x.toFixed(1)} ${at.y.toFixed(1)})`);
        text.textContent = line;
        return text;
      });
    }),
  );
  // Names come first, so a width only shows where it leaves every one of them clear.
  o.widths.replaceChildren(
    ...dimensions.flatMap((width) => {
      const box = widthBox(width);
      if (placed.some((p) => overlaps(p, box))) return [];
      const { at, text, angleDeg } = width;
      const el = document.createElementNS(SVG, 'text');
      el.setAttribute('x', at.x.toFixed(1));
      el.setAttribute('y', (at.y + WIDTH_TEXT_PX * 0.35).toFixed(1));
      el.setAttribute('transform', `rotate(${angleDeg.toFixed(1)} ${at.x.toFixed(1)} ${at.y.toFixed(1)})`);
      el.textContent = text;
      return [el];
    }),
  );
}

export function removeApartments(map: MapLibreMap): void {
  overlays.get(map)?.svg.remove();
  overlays.delete(map);
}
