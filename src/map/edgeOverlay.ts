import type { Map as MapLibreMap } from 'maplibre-gl';
import { formatDeltaM } from '../lib/sketch/edgeLabels';
import { screenOutwardNormal, type ScreenPx as Px } from '../lib/sketch/edgeScreen';
import type { SketchState } from '../lib/sketch/state';
import { EDGE_HIGHLIGHT_COLOURS, EDGE_HIGHLIGHT_STYLE } from '../theme';

export const EDGE_HANDLE_TESTID = 'edge-handle';
export const PULL_DELTA_TESTID = 'pull-delta';
export const VERTEX_HANDLE_TESTID = 'vertex-handle';
export const AT_BOUNDARY_TESTID = 'at-boundary';
export const AT_BOUNDARY_TEXT = 'At boundary';

type Part = 'handle' | 'delta' | 'boundary';
type Parts = Partial<Record<Part, HTMLElement>>;

const overlays = new WeakMap<MapLibreMap, Parts>();
const vertexHandles = new WeakMap<MapLibreMap, HTMLElement[]>();

const base = (testId: string): HTMLElement => {
  const el = document.createElement('div');
  el.dataset.testid = testId;
  Object.assign(el.style, { position: 'absolute', left: '0', top: '0', pointerEvents: 'none' });
  return el;
};

function pill(testId: string, background: string): HTMLElement {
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

function syncVertexHandles(map: MapLibreMap, ring: Px[] | null, clampedVertex: number | null): void {
  const handles = vertexHandles.get(map) ?? [];
  const want = ring?.length ?? 0;
  while (handles.length > want) handles.pop()?.remove();
  while (handles.length < want) {
    const el = vertexHandle(handles.length);
    map.getCanvasContainer().appendChild(el);
    handles.push(el);
  }
  vertexHandles.set(map, handles);
  const r = EDGE_HIGHLIGHT_STYLE.vertexHandleSizePx / 2;
  ring?.forEach((p, i) => {
    handles[i].style.transform = `translate(${p.x - r}px, ${p.y - r}px)`;
    handles[i].style.borderColor = i === clampedVertex ? EDGE_HIGHLIGHT_COLOURS.clamped : EDGE_HIGHLIGHT_COLOURS.vertexHandleBorder;
  });
}

function screenOutwardVertex(ring: Px[], vertex: number): Px {
  const n = ring.length;
  const a = screenOutwardNormal(ring, (vertex + n - 1) % n);
  const b = screenOutwardNormal(ring, vertex);
  const x = (a?.x ?? 0) + (b?.x ?? 0);
  const y = (a?.y ?? 0) + (b?.y ?? 0);
  const len = Math.hypot(x, y);
  return len > 0 ? { x: x / len, y: y / len } : { x: 0, y: -1 };
}

export function syncEdgeOverlay(map: MapLibreMap, state: SketchState): void {
  const editable = state.kind === 'closed' && state.confirmed ? state : null;
  const screen = editable ? editable.ring.map((p) => map.project(p)) : null;
  const edge = editable?.selectedEdge;
  const a = edge !== undefined ? screen?.[edge] : undefined;
  const b = edge !== undefined ? screen?.[(edge + 1) % (screen?.length ?? 1)] : undefined;
  const show = !!a && !!b;
  const mid = a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : { x: 0, y: 0 };
  const pull = editable?.pull;
  const vertexPull = pull && pull.kind !== 'parallel' ? pull : undefined;
  const moving = vertexPull ? screen?.[vertexPull.vertex] : undefined;

  syncVertexHandles(map, screen, pull?.clamped === 'boundary' && vertexPull ? vertexPull.vertex : null);

  const handle = place(map, 'handle', show);
  if (handle) {
    const r = EDGE_HIGHLIGHT_STYLE.handleDiameterPx / 2;
    handle.style.transform = `translate(${mid.x - r}px, ${mid.y - r}px)`;
  }
  const anchor = moving ?? (show ? mid : null);
  const delta = place(map, 'delta', !!pull && !!anchor);
  if (delta && pull && anchor) {
    const { x, y } = EDGE_HIGHLIGHT_STYLE.deltaPillOffsetPx;
    delta.textContent = formatDeltaM(pull.offsetM);
    delta.style.transform = `translate(${anchor.x + x}px, ${anchor.y + y}px) translateY(-100%)`;
  }
  let normal: Px | null = null;
  let spot: Px = mid;
  if (pull?.clamped === 'boundary' && screen) {
    if (vertexPull && moving) {
      normal = screenOutwardVertex(screen, vertexPull.vertex);
      spot = moving;
    } else if (show) normal = screenOutwardNormal(screen, edge as number);
  }
  const boundary = place(map, 'boundary', !!normal);
  if (boundary && normal) {
    const gap = EDGE_HIGHLIGHT_STYLE.boundaryPillGapPx;
    boundary.style.transform = `translate(${spot.x + normal.x * gap}px, ${spot.y + normal.y * gap}px) translate(${-50 + normal.x * 50}%, ${-50 + normal.y * 50}%)`;
  }
}

export function removeEdgeOverlay(map: MapLibreMap): void {
  const parts = overlays.get(map);
  if (parts) for (const el of Object.values(parts)) el?.remove();
  overlays.delete(map);
  for (const el of vertexHandles.get(map) ?? []) el.remove();
  vertexHandles.delete(map);
}
