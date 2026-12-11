import type { Map as MapLibreMap } from 'maplibre-gl';
import { formatDeltaM, formatHingeAngle } from '../lib/sketch/edgeLabels';
import type { RingHidden } from '../lib/sketch/facing';
import { localProjector } from '../lib/sketch/projection';
import { screenCentroid, screenOutwardNormal, type ScreenPx as Px } from '../lib/sketch/edgeScreen';
import type { SketchState } from '../lib/sketch/state';
import { EDGE_HIGHLIGHT_COLOURS, EDGE_HIGHLIGHT_STYLE } from '../theme';

export const EDGE_HANDLE_TESTID = 'edge-handle';
export const PULL_DELTA_TESTID = 'pull-delta';
export const VERTEX_HANDLE_TESTID = 'vertex-handle';
export const PULL_ANGLE_TESTID = 'pull-angle';
export const HINGE_PIVOT_TESTID = 'hinge-pivot';
export const HINGE_ARC_TESTID = 'hinge-arc';
export const AT_BOUNDARY_TESTID = 'at-boundary';
export const AT_BOUNDARY_TEXT = 'At boundary';

type Part = 'handle' | 'delta' | 'angle' | 'boundary' | 'pivot' | 'arc';
type Parts = Partial<Record<Part, HTMLElement>>;

const overlays = new WeakMap<MapLibreMap, Parts>();
const vertexHandles = new WeakMap<MapLibreMap, (HTMLElement | null)[]>();
const brightVertices = new WeakMap<MapLibreMap, Set<number>>();
const hoveredVertex = new WeakMap<MapLibreMap, number | null>();
const SVG_NS = 'http://www.w3.org/2000/svg';

const base = (testId: string): HTMLElement => {
  const el = document.createElement('div');
  el.dataset.testid = testId;
  Object.assign(el.style, { position: 'absolute', left: '0', top: '0', pointerEvents: 'none' });
  return el;
};

export function pill(testId: string, background: string): HTMLElement {
  const el = base(testId);
  Object.assign(el.style, {
    whiteSpace: 'nowrap',
    padding: EDGE_HIGHLIGHT_STYLE.pillPadding,
    borderRadius: EDGE_HIGHLIGHT_STYLE.pillRadius,
    background,
    color: EDGE_HIGHLIGHT_COLOURS.pillText,
    font: `${EDGE_HIGHLIGHT_STYLE.pillWeight} ${EDGE_HIGHLIGHT_STYLE.pillTextPx}px/1.2 system-ui, sans-serif`,
  });
  return el;
}

function create(part: Part): HTMLElement {
  if (part === 'angle') return pill(PULL_ANGLE_TESTID, EDGE_HIGHLIGHT_COLOURS.deltaPillBackground);
  if (part === 'pivot') {
    const el = base(HINGE_PIVOT_TESTID);
    const d = EDGE_HIGHLIGHT_STYLE.hingePivotDiameterPx;
    Object.assign(el.style, { width: `${d}px`, height: `${d}px`, borderRadius: '50%', background: EDGE_HIGHLIGHT_COLOURS.hingePivotFill });
    return el;
  }
  if (part === 'arc') {
    const svg = document.createElementNS(SVG_NS, 'svg') as unknown as HTMLElement;
    svg.dataset.testid = HINGE_ARC_TESTID;
    Object.assign(svg.style, { position: 'absolute', left: '0', top: '0', width: '1px', height: '1px', overflow: 'visible', pointerEvents: 'none' });
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', EDGE_HIGHLIGHT_COLOURS.hingeArcStroke);
    path.setAttribute('stroke-width', String(EDGE_HIGHLIGHT_STYLE.hingeArcWidthPx));
    path.setAttribute('stroke-dasharray', EDGE_HIGHLIGHT_STYLE.hingeArcDash);
    path.setAttribute('stroke-opacity', String(EDGE_HIGHLIGHT_STYLE.hingeArcOpacity));
    svg.appendChild(path);
    return svg;
  }
  if (part === 'delta') return pill(PULL_DELTA_TESTID, EDGE_HIGHLIGHT_COLOURS.deltaPillBackground);
  if (part === 'boundary') {
    const el = pill(AT_BOUNDARY_TESTID, EDGE_HIGHLIGHT_COLOURS.boundaryPillBackground);
    el.textContent = AT_BOUNDARY_TEXT;
    return el;
  }
  const el = base(EDGE_HANDLE_TESTID);
  const d = EDGE_HIGHLIGHT_STYLE.handleDiameterPx;
  Object.assign(el.style, {
    boxSizing: 'border-box',
    width: `${d}px`,
    height: `${d}px`,
    borderRadius: '50%',
    background: EDGE_HIGHLIGHT_COLOURS.handleFill,
    border: `${EDGE_HIGHLIGHT_STYLE.handleBorderPx}px solid ${EDGE_HIGHLIGHT_COLOURS.handleBorder}`,
  });
  return el;
}

function place(map: MapLibreMap, part: Part, visible: boolean): HTMLElement | null {
  const parts = overlays.get(map) ?? {};
  const el = parts[part];
  if (!visible) {
    el?.remove();
    delete parts[part];
    return null;
  }
  if (el) return el;
  const made = create(part);
  parts[part] = made;
  overlays.set(map, parts);
  map.getCanvasContainer().appendChild(made);
  return made;
}

function vertexHandle(index: number): HTMLElement {
  const el = base(VERTEX_HANDLE_TESTID);
  el.dataset.vertex = String(index);
  const d = EDGE_HIGHLIGHT_STYLE.vertexHandleSizePx;
  Object.assign(el.style, {
    boxSizing: 'border-box',
    width: `${d}px`,
    height: `${d}px`,
    background: EDGE_HIGHLIGHT_COLOURS.vertexHandleFill,
    border: `${EDGE_HIGHLIGHT_STYLE.vertexHandleBorderPx}px solid ${EDGE_HIGHLIGHT_COLOURS.vertexHandleBorder}`,
  });
  return el;
}

function applyVertexOpacity(map: MapLibreMap): void {
  const bright = brightVertices.get(map) ?? new Set<number>();
  const hover = hoveredVertex.get(map) ?? null;
  (vertexHandles.get(map) ?? []).forEach((el, i) => {
    if (!el) return;
    el.style.opacity = String(bright.has(i) || i === hover ? 1 : EDGE_HIGHLIGHT_STYLE.vertexHandleDimOpacity);
  });
}

export function setOverlayHoverVertex(map: MapLibreMap, vertex: number | null): void {
  if ((hoveredVertex.get(map) ?? null) === vertex) return;
  hoveredVertex.set(map, vertex);
  applyVertexOpacity(map);
}

function syncVertexHandles(map: MapLibreMap, ring: Px[] | null, clampedVertex: number | null, bright: Set<number>, hidden: RingHidden | null): void {
  const handles = vertexHandles.get(map) ?? [];
  const want = ring?.length ?? 0;
  while (handles.length > want) handles.pop()?.remove();
  while (handles.length < want) handles.push(null);
  vertexHandles.set(map, handles);
  const r = EDGE_HIGHLIGHT_STYLE.vertexHandleSizePx / 2;
  ring?.forEach((p, i) => {
    if (hidden?.vertices[i]) {
      handles[i]?.remove();
      handles[i] = null;
      return;
    }
    let el = handles[i];
    if (!el) {
      el = vertexHandle(i);
      map.getCanvasContainer().appendChild(el);
      handles[i] = el;
    }
    el.style.transform = `translate(${p.x - r}px, ${p.y - r}px)`;
    el.style.borderColor = i === clampedVertex ? EDGE_HIGHLIGHT_COLOURS.clamped : EDGE_HIGHLIGHT_COLOURS.vertexHandleBorder;
  });
  brightVertices.set(map, bright);
  applyVertexOpacity(map);
}

function hingeAngleDeg(start: [number, number][], now: [number, number][], vertex: number, pivot: number): number {
  const { project } = localProjector(start[pivot]);
  const [px, py] = project(start[pivot]);
  const [sx, sy] = project(start[vertex]);
  const [nx, ny] = project(now[vertex]);
  const a0 = Math.atan2(sy - py, sx - px);
  const a1 = Math.atan2(ny - py, nx - px);
  let d = a1 - a0;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d <= -Math.PI) d += 2 * Math.PI;
  return (d * 180) / Math.PI;
}

function hingeArcPath(pivot: Px, startFar: Px, nowFar: Px): string {
  const a0 = Math.atan2(startFar.y - pivot.y, startFar.x - pivot.x);
  const a1 = Math.atan2(nowFar.y - pivot.y, nowFar.x - pivot.x);
  let d = a1 - a0;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d <= -Math.PI) d += 2 * Math.PI;
  const r = Math.max(Math.hypot(nowFar.x - pivot.x, nowFar.y - pivot.y), EDGE_HIGHLIGHT_STYLE.hingeArcMinRadiusPx);
  const from = { x: pivot.x + r * Math.cos(a0), y: pivot.y + r * Math.sin(a0) };
  const to = { x: pivot.x + r * Math.cos(a1), y: pivot.y + r * Math.sin(a1) };
  return `M ${from.x} ${from.y} A ${r} ${r} 0 0 ${d > 0 ? 1 : 0} ${to.x} ${to.y}`;
}

function towardCentroid(screen: Px[], from: Px): Px {
  const c = screenCentroid(screen);
  const len = Math.hypot(c.x - from.x, c.y - from.y);
  return len > 0 ? { x: (c.x - from.x) / len, y: (c.y - from.y) / len } : { x: 0, y: 0 };
}

const beside = (spot: Px, dir: Px, gap: number) =>
  `translate(${spot.x + dir.x * gap}px, ${spot.y + dir.y * gap}px) translate(${-50 + dir.x * 50}%, ${-50 + dir.y * 50}%)`;

export function syncEdgeOverlay(map: MapLibreMap, state: SketchState, hidden: RingHidden | null = null): void {
  const editable = state.kind === 'closed' && state.confirmed ? state : null;
  const screen = editable ? editable.ring.map((p) => map.project(p)) : null;
  const n = screen?.length ?? 0;
  const edge = editable?.selectedEdge;
  const a = edge !== undefined ? screen?.[edge] : undefined;
  const b = edge !== undefined ? screen?.[(edge + 1) % n] : undefined;
  const show = !!a && !!b && !(edge !== undefined && hidden?.edges[edge]);
  const mid = a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : { x: 0, y: 0 };
  const pull = editable?.pull;
  const vertexPull = pull && pull.kind !== 'parallel' ? pull : undefined;
  const hinge = pull?.kind === 'hinge' ? pull : undefined;
  const moving = vertexPull ? screen?.[vertexPull.vertex] : undefined;
  const boundary = pull?.clamped === 'boundary';

  const bright = new Set<number>();
  if (show && edge !== undefined) {
    bright.add(edge);
    bright.add((edge + 1) % n);
  }
  if (editable?.selectedVertex !== undefined) bright.add(editable.selectedVertex);
  if (vertexPull) bright.add(vertexPull.vertex);
  syncVertexHandles(map, screen, boundary && vertexPull ? vertexPull.vertex : null, bright, hidden);

  const handle = place(map, 'handle', show);
  if (handle) {
    const r = EDGE_HIGHLIGHT_STYLE.handleDiameterPx / 2;
    handle.style.transform = `translate(${mid.x - r}px, ${mid.y - r}px)`;
  }

  const delta = place(map, 'delta', pull?.kind === 'parallel' && !boundary && show);
  if (delta && pull && screen && edge !== undefined) {
    delta.textContent = formatDeltaM(pull.offsetM);
    delta.style.transform = beside(mid, screenOutwardNormal(screen, edge) ?? { x: 0, y: -1 }, EDGE_HIGHLIGHT_STYLE.deltaPillOutwardPx);
  }

  const pivotPx = hinge ? screen?.[hinge.pivot] : undefined;
  const startFar = hinge ? map.project(hinge.startRing[hinge.vertex]) : undefined;
  const angle = place(map, 'angle', !!hinge && !boundary && !!moving);
  if (angle && hinge && moving) {
    const { x, y } = EDGE_HIGHLIGHT_STYLE.deltaPillOffsetPx;
    angle.textContent = formatHingeAngle(hingeAngleDeg(hinge.startRing, (editable as { ring: [number, number][] }).ring, hinge.vertex, hinge.pivot));
    angle.style.transform = `translate(${moving.x + x}px, ${moving.y + y}px) translateY(-100%)`;
  }
  const pivot = place(map, 'pivot', !!pivotPx);
  if (pivot && pivotPx) {
    const r = EDGE_HIGHLIGHT_STYLE.hingePivotDiameterPx / 2;
    pivot.style.transform = `translate(${pivotPx.x - r}px, ${pivotPx.y - r}px)`;
  }
  const arc = place(map, 'arc', !!pivotPx && !!startFar && !!moving);
  if (arc && pivotPx && startFar && moving) arc.firstElementChild?.setAttribute('d', hingeArcPath(pivotPx, startFar, moving));

  let spot: Px | null = null;
  if (boundary && screen) {
    if (vertexPull && moving) spot = moving;
    else if (pull?.kind === 'parallel' && show) spot = mid;
  }
  const pillEl = place(map, 'boundary', !!spot);
  if (pillEl && spot && screen) {
    const dir = towardCentroid(screen, spot);
    const gap = EDGE_HIGHLIGHT_STYLE.atBoundaryOffsetPx;
    pillEl.style.transform = beside(spot, dir, gap);
  }
}

export function removeEdgeOverlay(map: MapLibreMap): void {
  const parts = overlays.get(map);
  if (parts) for (const el of Object.values(parts)) el?.remove();
  overlays.delete(map);
  for (const el of vertexHandles.get(map) ?? []) el?.remove();
  vertexHandles.delete(map);
  brightVertices.delete(map);
  hoveredVertex.delete(map);
}
