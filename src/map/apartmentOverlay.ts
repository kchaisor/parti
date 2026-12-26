import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { homeSize, premisesSize } from '../lib/sketch/apartmentRules';
import type { FloorPlan } from '../lib/sketch/apartments';
import { frontAt } from '../lib/sketch/blocks';
import { insideRing } from '../lib/sketch/clip';
import type { Metres } from '../lib/sketch/projection';
import { topOf } from '../lib/sketch/floors';
import type { Form } from '../lib/sketch/state';
import type { Tier } from '../lib/sketch/stepBacks';
import { PLAN_COLOURS } from '../theme';
import { blockView, hiddenBy, roofPoint, shownTiers } from './blockOverlay';

export const APARTMENTS_TESTID = 'apartment-lines';
const SVG = 'http://www.w3.org/2000/svg';
const STAIR_TREADS = 6;
const MIN_SAMPLES = 10;
const LINE_PX = 13;

interface Px {
  x: number;
  y: number;
}
interface Overlay {
  svg: SVGSVGElement;
  walls: SVGPathElement;
  symbols: SVGPathElement;
  selected: SVGPathElement;
  labels: SVGGElement;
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
  const symbols = path(PLAN_COLOURS.coreLine, 1);
  const selected = path(PLAN_COLOURS.selected, 3);
  const labels = document.createElementNS(SVG, 'g');
  for (const [name, value] of Object.entries({ 'text-anchor': 'middle', 'font-family': 'system-ui, sans-serif', 'font-size': '11', fill: PLAN_COLOURS.text, stroke: PLAN_COLOURS.halo, 'stroke-width': '3', 'stroke-linejoin': 'round', 'paint-order': 'stroke' })) labels.setAttribute(name, value);
  svg.append(labels);
  const overlay = { svg, walls, symbols, selected, labels };
  overlays.set(map, overlay);
  map.getContainer().querySelector('.maplibregl-canvas-container')?.after(svg);
  return overlay;
}

type Segment = [Position, Position];
const edges = (ring: Position[]): Segment[] => ring.map((p, i) => [p, ring[(i + 1) % ring.length]]);
const between = (a: Position, b: Position, t: number): Position => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** Just inside a room's corner, so it is read as on that room's block. */
const inward = (p: Position, ring: Position[]): Position => between(p, [ring.reduce((n, q) => n + q[0], 0) / ring.length, ring.reduce((n, q) => n + q[1], 0) / ring.length], 0.002);

/** Treads across the short way of a stair. */
function treads([a, b, c, d]: Position[], wide: boolean): Segment[] {
  return Array.from({ length: STAIR_TREADS - 1 }, (_, i): Segment => {
    const t = (i + 1) / STAIR_TREADS;
    return wide ? [between(a, b, t), between(d, c, t)] : [between(a, d, t), between(b, c, t)];
  });
}

interface Label {
  at: Px;
  lines: string[];
  /** Turned to run along a corridor. */
  angleDeg?: number;
  /** Room on screen. */
  width: number;
  height: number;
}

const LOADING_LABEL = { double: 'Double loaded', single: 'Single loaded' } as const;

/** A building on the lot. Without floors it only hides what is behind it. */
export interface PlannedBuilding {
  form: Form;
  floors: FloorPlan[] | null;
  /** Stairs and lifts above the roof. */
  heads: Tier[];
  selectedBlock?: string;
  /** The outline of the picked apartment. */
  picked?: Position[] | null;
}

/** Adds the lines and labels of one building, or just the edges of its roofs when they are on, and returns the outline of its picked apartment or block. */
function drawPlan(map: MapLibreMap, building: PlannedBuilding, buildings: PlannedBuilding[], top: number, roof: boolean, paths: { walls: string; symbols: string }, labels: Label[]): string {
  const { form: s, floors, picked } = building;
  const view = floors && blockView(map, s);
  if (!view) return '';
  // Looking straight down there is no form to see, so the plan shows.
  const roofed = roof && !view.flat;
  const tiers = shownTiers(s, top);
  const blocks = roofed ? [...tiers, ...building.heads] : tiers;
  const rings = blocks.map((b) => b.ring.map(view.project));
  const hidden = hiddenBy(map, buildings.filter((b) => b !== building).map((b) => (roofed ? { ...b.form, heads: b.heads } : b.form)), top);
  const lone = blocks.length === 1 && buildings.length === 1;
  /** The highest tier over this spot, or -1. */
  const ownerOf = (m: Metres) => rings.reduce((best, r, i) => (insideRing(m, r) && (best < 0 || blocks[i].storeys > blocks[best].storeys) ? i : best), -1);

  for (const storeys of new Set(blocks.map((b) => b.storeys))) {
    const plan = floors.find((f) => storeys >= f.from && storeys <= f.to);
    if (!plan && !roofed) continue;
    const topM = view.flat ? 0 : topOf(view.heights, storeys);
    const px = (p: Position) => view.cam.project([...view.project(p), topM]);
    /** On a roof at this height, and not behind a taller block. */
    const seen = (p: Position) => {
      if (lone) return true;
      if (hidden(px(p), topM)) return false;
      const m = view.project(p);
      const near = [m, [m[0] + 0.05, m[1]], [m[0] - 0.05, m[1]], [m[0], m[1] + 0.05], [m[0], m[1] - 0.05]] as Metres[];
      const on = new Set(near.map(ownerOf).filter((i) => i >= 0));
      if (![...on].some((i) => blocks[i].storeys === storeys) || [...on].some((i) => blocks[i].storeys > storeys)) return false;
      const front = frontAt(blocks, px(p), view);
      return front === null || [...on].some((i) => blocks[i] === front);
    };
    const lengthM = ([a, b]: Segment) => {
      const [m, n] = [view.project(a), view.project(b)];
      return Math.hypot(n[0] - m[0], n[1] - m[1]);
    };
    const longer = (a: Segment, b: Segment) => (lengthM(a) >= lengthM(b) ? a : b);
    const draw = (segments: Segment[]) =>
      segments
        .map(([a, b]) => {
          if (lone) {
            const [p, q] = [px(a), px(b)];
            return `M${p.x.toFixed(1)} ${p.y.toFixed(1)}L${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
          }
          let d = '';
          let pen = false;
          const samples = Math.max(MIN_SAMPLES, Math.ceil(lengthM([a, b])));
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
    if (roofed || !plan) {
      paths.walls += draw(blocks.filter((b) => b.storeys === storeys).flatMap((b) => edges(b.ring)));
      continue;
    }
    paths.walls += draw([...plan.homes.map((h) => h.ring), ...plan.premises.map((p) => p.ring), ...plan.corridors, ...plan.lobbies, ...plan.cores.map((c) => c.ring)].flatMap(edges));
    paths.symbols += draw(
      plan.cores.flatMap((c) => {
        const [a, b, , d] = c.stair;
        const wide = lengthM([a, b]) > lengthM([a, d]);
        return [...edges(c.stair), ...treads(c.stair, wide), ...c.lifts.flatMap((l) => [...edges(l), [l[0], l[2]] as Segment, [l[1], l[3]] as Segment])];
      }),
    );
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
      labels.push({ at: px(at), lines: [LOADING_LABEL[w.loading]], angleDeg: angle > 90 ? angle - 180 : angle < -90 ? angle + 180 : angle, width: Math.hypot(n.x - m.x, n.y - m.y), height: LINE_PX });
    });
    plan.lobbies.forEach((ring) => {
      const at = between(ring[0], ring[2], 0.5);
      if (seen(at)) labels.push({ at: px(at), lines: ['Lobby'], ...room(ring) });
    });
    plan.premises.forEach((p, i) => {
      if (seen(p.label)) labels.push({ at: px(p.label), lines: [`${i + 1}. ${premisesSize(p.kind).short}`, `${Math.round(p.areaM2)} m²`], ...room(p.ring) });
    });
    plan.homes.forEach((h, i) => {
      if (seen(h.label)) labels.push({ at: px(h.label), lines: [`${i + 1}. ${homeSize(h.kind).short}`, `${Math.round(h.areaM2)} m²${h.kept ? ', locked' : ''}`], ...room(h.ring) });
    });
  }
  // Tiers are listed from the ground up, so the last is the block's top roof.
  const chosen = s.split ? tiers.filter((b) => b.path === building.selectedBlock).pop() : undefined;
  // Part of a home can lie under the floors above, so its lowest corner gives its height.
  const corners = picked?.flatMap((p) => roofPoint(map, s, inward(p, picked), top) ?? []) ?? [];
  const [shape, height] = corners.length ? [picked!, Math.min(...corners.map((c) => c.height))] : [chosen?.ring ?? [], chosen && !view.flat ? topOf(view.heights, chosen.storeys) : 0];
  const outline = shape.map((p) => view.cam.project([...view.project(p), height]));
  return outline.length ? `M${outline.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L')}Z` : '';
}

/** Draws the plan of the top floor shown on each block: walls, stairs, lifts and labels. With the roof on, draws its edges instead. */
export function syncApartments(map: MapLibreMap, buildings: PlannedBuilding[], top: number, roof: boolean): void {
  if (!buildings.some((b) => b.floors)) {
    const o = overlays.get(map);
    if (o) o.svg.style.display = 'none';
    return;
  }
  const o = overlayFor(map);
  o.svg.style.display = '';
  const paths = { walls: '', symbols: '' };
  const labels: Label[] = [];
  const selected = buildings.map((b) => drawPlan(map, b, buildings, top, roof, paths, labels)).join('');
  o.walls.setAttribute('d', paths.walls);
  o.symbols.setAttribute('d', paths.symbols);
  o.selected.setAttribute('d', selected);

  const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
  o.labels.replaceChildren(
    ...labels.flatMap(({ at, lines, angleDeg, width, height }) => {
      const wide = Math.max(...lines.map((l) => l.length)) * 6.2;
      const tall = lines.length * LINE_PX;
      if (width < wide || height < tall) return [];
      const box = { x0: at.x - wide / 2, x1: at.x + wide / 2, y0: at.y - tall / 2, y1: at.y + tall / 2 };
      if (angleDeg === undefined && placed.some((p) => p.x0 < box.x1 && p.x1 > box.x0 && p.y0 < box.y1 && p.y1 > box.y0)) return [];
      if (angleDeg === undefined) placed.push(box);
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
}

export function removeApartments(map: MapLibreMap): void {
  overlays.get(map)?.svg.remove();
  overlays.delete(map);
}
