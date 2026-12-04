import type { Map as MapLibreMap } from 'maplibre-gl';
import { formatDeltaM } from '../lib/sketch/edgeLabels';
import { screenOutwardNormal } from '../lib/sketch/edgeScreen';
import type { SketchState } from '../lib/sketch/state';
import { EDGE_HIGHLIGHT_COLOURS, EDGE_HIGHLIGHT_STYLE } from '../theme';

export const EDGE_HANDLE_TESTID = 'edge-handle';
export const PULL_DELTA_TESTID = 'pull-delta';
export const AT_BOUNDARY_TESTID = 'at-boundary';
export const AT_BOUNDARY_TEXT = 'At boundary';

type Part = 'handle' | 'delta' | 'boundary';
type Parts = Partial<Record<Part, HTMLElement>>;

const overlays = new WeakMap<MapLibreMap, Parts>();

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

export function syncEdgeOverlay(map: MapLibreMap, state: SketchState): void {
  const edge = state.kind === 'closed' && state.confirmed ? state.selectedEdge : undefined;
  const ring = state.kind === 'closed' && edge !== undefined ? state.ring.map((p) => map.project(p)) : null;
  const a = ring?.[edge as number];
  const b = ring?.[((edge as number) + 1) % (ring?.length ?? 1)];
  const show = !!ring && !!a && !!b && state.kind === 'closed';
  const mid = show ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : { x: 0, y: 0 };
  const pull = state.kind === 'closed' ? state.pull : undefined;

  const handle = place(map, 'handle', show);
  if (handle) {
    const r = EDGE_HIGHLIGHT_STYLE.handleDiameterPx / 2;
    handle.style.transform = `translate(${mid.x - r}px, ${mid.y - r}px)`;
  }
  const delta = place(map, 'delta', show && !!pull);
  if (delta && pull) {
    const { x, y } = EDGE_HIGHLIGHT_STYLE.deltaPillOffsetPx;
    delta.textContent = formatDeltaM(pull.offsetM);
    delta.style.transform = `translate(${mid.x + x}px, ${mid.y + y}px) translateY(-100%)`;
  }
  const normal = show && pull?.clamped === 'boundary' && ring ? screenOutwardNormal(ring, edge as number) : null;
  const boundary = place(map, 'boundary', !!normal);
  if (boundary && normal) {
    const gap = EDGE_HIGHLIGHT_STYLE.boundaryPillGapPx;
    boundary.style.transform = `translate(${mid.x + normal.x * gap}px, ${mid.y + normal.y * gap}px) translate(${-50 + normal.x * 50}%, ${-50 + normal.y * 50}%)`;
  }
}

export function removeEdgeOverlay(map: MapLibreMap): void {
  const parts = overlays.get(map);
  if (parts) for (const el of Object.values(parts)) el?.remove();
  overlays.delete(map);
}
