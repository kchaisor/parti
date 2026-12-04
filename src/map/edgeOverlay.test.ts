// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { BUILDING_TYPES } from '../lib/sketch/buildingTypes';
import { formatDeltaM } from '../lib/sketch/edgeLabels';
import { localProjector } from '../lib/sketch/projection';
import { initialSketch, sketchReducer, type SketchAction, type SketchState } from '../lib/sketch/state';
import { at, ORIGIN, parcelRect } from '../lib/sketch/testGeo';
import { EDGE_HIGHLIGHT_COLOURS, EDGE_HIGHLIGHT_STYLE } from '../theme';
import { AT_BOUNDARY_TESTID, AT_BOUNDARY_TEXT, EDGE_HANDLE_TESTID, PULL_DELTA_TESTID, removeEdgeOverlay, syncEdgeOverlay, VERTEX_HANDLE_TESTID } from './edgeOverlay';

const PX_PER_M = 10;
const { project: toM } = localProjector(ORIGIN);
const toScreen = (p: [number, number]) => {
  const [x, y] = toM(p);
  return { x: 400 + x * PX_PER_M, y: 300 - y * PX_PER_M };
};

function fakeMap() {
  const container = document.createElement('div');
  return { container, getCanvasContainer: () => container, project: toScreen };
}
const shift = (el: HTMLElement) => (el.style.transform.match(/translate\((-?[\d.]+)px, (-?[\d.]+)px\)/) ?? []).slice(1).map(Number);
const find = (m: ReturnType<typeof fakeMap>, id: string) => m.container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;

const rect = [at(0, 0), at(20, 0), at(20, 10), at(0, 10)];
const confirmed = ([
  { type: 'parcelSelected' },
  { type: 'chooseType', id: BUILDING_TYPES[0].id },
  ...rect.map((point) => ({ type: 'addVertex', point })),
  { type: 'finish' },
  { type: 'confirm' },
] as SketchAction[]).reduce(sketchReducer, initialSketch);
const parcel = parcelRect(-5, -5, 40, 20);
const apply = (s: SketchState, ...a: SketchAction[]) => a.reduce(sketchReducer, s);
const selected = apply(confirmed, { type: 'selectEdge', edge: 1 });
const pulling = (x: number) => apply(selected, { type: 'pullStart', edge: 1, point: at(20, 5) }, { type: 'pullMove', point: at(x, 5), parcel });

describe('edge handle', () => {
  it('is a 10px white circle with a 2px #1A73E8 border, click-through, centred on the selected edge', () => {
    const m = fakeMap();
    syncEdgeOverlay(m as never, selected);
    const h = find(m, EDGE_HANDLE_TESTID)!;
    expect(h.style.width).toBe('10px');
    expect(h.style.height).toBe('10px');
    expect(h.style.borderRadius).toBe('50%');
    expect(h.style.pointerEvents).toBe('none');
    expect(h.style.boxSizing).toBe('border-box');
    expect(h.style.border).toBe('2px solid rgb(26, 115, 232)');
    expect(h.style.background).toBe('rgb(255, 255, 255)');
    const mid = toScreen(at(20, 5));
    expect(shift(h)[0]).toBeCloseTo(mid.x - 5, 3);
    expect(shift(h)[1]).toBeCloseTo(mid.y - 5, 3);
    expect(EDGE_HIGHLIGHT_COLOURS.handleBorder).toBe('#1A73E8');
  });

  it('shows whenever an edge is selected, including during a pull, and goes with the selection', () => {
    const m = fakeMap();
    syncEdgeOverlay(m as never, confirmed);
    expect(find(m, EDGE_HANDLE_TESTID)).toBeNull();
    syncEdgeOverlay(m as never, selected);
    expect(find(m, EDGE_HANDLE_TESTID)).not.toBeNull();
    syncEdgeOverlay(m as never, pulling(23));
    expect(m.container.querySelectorAll(`[data-testid="${EDGE_HANDLE_TESTID}"]`)).toHaveLength(1);
    syncEdgeOverlay(m as never, apply(selected, { type: 'selectEdge', edge: null }));
    expect(find(m, EDGE_HANDLE_TESTID)).toBeNull();
  });

  it('follows the dragged edge', () => {
    const m = fakeMap();
    syncEdgeOverlay(m as never, pulling(23));
    const mid = toScreen(at(23, 5));
    expect(shift(find(m, EDGE_HANDLE_TESTID)!)[0]).toBeCloseTo(mid.x - 5, 3);
  });

  it('removeEdgeOverlay clears every part', () => {
    const m = fakeMap();
    syncEdgeOverlay(m as never, pulling(300));
    removeEdgeOverlay(m as never);
    expect(m.container.children).toHaveLength(0);
  });
});

describe('formatDeltaM', () => {
  it('always carries a sign, one decimal and a space before m', () => {
    expect(formatDeltaM(1.24)).toBe('+1.2 m');
    expect(formatDeltaM(-0.4)).toBe('−0.4 m');
    expect(formatDeltaM(0)).toBe('+0.0 m');
    expect(formatDeltaM(-0.04)).toBe('+0.0 m');
    expect(formatDeltaM(12)).toBe('+12.0 m');
  });
});

describe('pull delta pill', () => {
  it('is hidden with no pull and shown at the handle during one, white 11px semibold on #1A73E8', () => {
    const m = fakeMap();
    syncEdgeOverlay(m as never, selected);
    expect(find(m, PULL_DELTA_TESTID)).toBeNull();
    syncEdgeOverlay(m as never, pulling(21.2));
    const d = find(m, PULL_DELTA_TESTID)!;
    expect(d.textContent).toBe('+1.2 m');
    expect(d.style.pointerEvents).toBe('none');
    expect(d.style.padding).toBe('2px 6px');
    expect(d.style.borderRadius).toBe('999px');
    expect(d.style.fontSize).toBe('11px');
    expect(d.style.fontWeight).toBe('600');
    expect(d.style.color).toBe('rgb(255, 255, 255)');
    expect(d.style.background).toBe('rgb(26, 115, 232)');
    const mid = toScreen(at(21.2, 5));
    const { x, y } = EDGE_HIGHLIGHT_STYLE.deltaPillOffsetPx;
    expect(shift(d)[0]).toBeCloseTo(mid.x + x, 3);
    expect(shift(d)[1]).toBeCloseTo(mid.y + y, 3);
    expect(d.style.transform).toContain('translateY(-100%)');
    expect(Math.abs(x)).toBeGreaterThan(EDGE_HIGHLIGHT_STYLE.handleDiameterPx / 2);
  });

  it('updates live with the offset and a negative pull reads with a minus', () => {
    const m = fakeMap();
    syncEdgeOverlay(m as never, pulling(23));
    expect(find(m, PULL_DELTA_TESTID)!.textContent).toBe('+3.0 m');
    syncEdgeOverlay(m as never, pulling(18.6));
    expect(find(m, PULL_DELTA_TESTID)!.textContent).toBe('−1.4 m');
    syncEdgeOverlay(m as never, apply(pulling(18.6), { type: 'pullEnd' }));
    expect(find(m, PULL_DELTA_TESTID)).toBeNull();
  });
});

describe('At boundary pill', () => {
  it('shows only for a boundary clamp: white 11px semibold on #B3261E, outside the edge', () => {
    const m = fakeMap();
    syncEdgeOverlay(m as never, pulling(23));
    expect(find(m, AT_BOUNDARY_TESTID)).toBeNull();
    const clamped = pulling(300);
    expect((clamped as { pull: { clamped: string } }).pull.clamped).toBe('boundary');
    syncEdgeOverlay(m as never, clamped);
    const p = find(m, AT_BOUNDARY_TESTID)!;
    expect(p.textContent).toBe('At boundary');
    expect(AT_BOUNDARY_TEXT).toBe('At boundary');
    expect(p.style.pointerEvents).toBe('none');
    expect(p.style.padding).toBe('2px 6px');
    expect(p.style.borderRadius).toBe('999px');
    expect(p.style.fontSize).toBe('11px');
    expect(p.style.fontWeight).toBe('600');
    expect(p.style.color).toBe('rgb(255, 255, 255)');
    expect(p.style.background).toBe('rgb(179, 38, 30)');
    const r = (clamped as { ring: [number, number][] }).ring;
    const mid = toScreen([(r[1][0] + r[2][0]) / 2, (r[1][1] + r[2][1]) / 2]);
    const gap = EDGE_HIGHLIGHT_STYLE.boundaryPillGapPx;
    expect(shift(p)[0]).toBeCloseTo(mid.x + gap, 3);
    expect(shift(p)[1]).toBeCloseTo(mid.y, 3);
    expect(p.style.transform).toContain('translate(0%, -50%)');
  });

  it('is absent for a min-size clamp, whose clamped colour still applies', () => {
    const m = fakeMap();
    const minSize = pulling(-300);
    expect((minSize as { pull: { clamped: string } }).pull.clamped).toBe('min-size');
    syncEdgeOverlay(m as never, minSize);
    expect(find(m, AT_BOUNDARY_TESTID)).toBeNull();
    expect(find(m, PULL_DELTA_TESTID)).not.toBeNull();
  });

  it('goes away when the pull ends', () => {
    const m = fakeMap();
    syncEdgeOverlay(m as never, pulling(300));
    syncEdgeOverlay(m as never, apply(pulling(300), { type: 'pullEnd' }));
    expect(find(m, AT_BOUNDARY_TESTID)).toBeNull();
  });
});

describe('vertex handles', () => {
  const handles = (m: ReturnType<typeof fakeMap>) => [...m.container.querySelectorAll(`[data-testid="${VERTEX_HANDLE_TESTID}"]`)] as HTMLElement[];
  const vertexPull = (x: number, y: number, vertex = 2) => apply(confirmed, { type: 'pullStart', kind: 'vertex', vertex, point: at(20, 10) }, { type: 'pullMove', point: at(x, y), parcel });
  const hingePull = (x: number, y: number) => apply(confirmed, { type: 'pullStart', kind: 'hinge', edge: 1, vertex: 2, point: at(20, 10) }, { type: 'pullMove', point: at(x, y), parcel });

  it('every vertex has a 10px white square with a 2px #1A73E8 border, click-through and indexed, once confirmed', () => {
    const m = fakeMap();
    syncEdgeOverlay(m as never, confirmed);
    const hs = handles(m);
    expect(hs).toHaveLength(4);
    hs.forEach((h, i) => {
      expect(h.dataset.vertex).toBe(String(i));
      expect(h.style.width).toBe('10px');
      expect(h.style.height).toBe('10px');
      expect(h.style.borderRadius).toBe('');
      expect(h.style.pointerEvents).toBe('none');
      expect(h.style.boxSizing).toBe('border-box');
      expect(h.style.border).toBe('2px solid rgb(26, 115, 232)');
      expect(h.style.background).toBe('rgb(255, 255, 255)');
      const p = toScreen(rect[i]);
      expect(shift(h)[0]).toBeCloseTo(p.x - 5, 3);
      expect(shift(h)[1]).toBeCloseTo(p.y - 5, 3);
    });
    expect(EDGE_HIGHLIGHT_STYLE.vertexHandleSizePx).toBe(10);
    expect(EDGE_HIGHLIGHT_STYLE.vertexHandleBorderPx).toBe(2);
    expect(EDGE_HIGHLIGHT_COLOURS.vertexHandleBorder).toBe('#1A73E8');
  });

  it('is a square where the midpoint handle is a circle', () => {
    const m = fakeMap();
    syncEdgeOverlay(m as never, selected);
    expect(find(m, EDGE_HANDLE_TESTID)!.style.borderRadius).toBe('50%');
    expect(handles(m)[0].style.borderRadius).not.toBe('50%');
  });

  it('is absent before Confirm and removed with the overlay, and is not duplicated on re-sync', () => {
    const m = fakeMap();
    const drawn = [...[{ type: 'parcelSelected' }, { type: 'chooseType', id: BUILDING_TYPES[0].id }, ...rect.map((point) => ({ type: 'addVertex', point })), { type: 'finish' }] as SketchAction[]].reduce(sketchReducer, initialSketch);
    syncEdgeOverlay(m as never, drawn);
    expect(handles(m)).toHaveLength(0);
    syncEdgeOverlay(m as never, confirmed);
    syncEdgeOverlay(m as never, confirmed);
    expect(handles(m)).toHaveLength(4);
    syncEdgeOverlay(m as never, drawn);
    expect(handles(m)).toHaveLength(0);
    syncEdgeOverlay(m as never, confirmed);
    removeEdgeOverlay(m as never);
    expect(m.container.children).toHaveLength(0);
  });

  it('follows the dragged vertex', () => {
    const m = fakeMap();
    syncEdgeOverlay(m as never, vertexPull(23, 13));
    const p = toScreen(at(23, 13));
    expect(shift(handles(m)[2])[0]).toBeCloseTo(p.x - 5, 2);
    expect(shift(handles(m)[2])[1]).toBeCloseTo(p.y - 5, 2);
  });

  it('the midpoint handle is hidden during a vertex drag and shown during a hinge drag', () => {
    const m = fakeMap();
    syncEdgeOverlay(m as never, vertexPull(23, 13));
    expect(find(m, EDGE_HANDLE_TESTID)).toBeNull();
    syncEdgeOverlay(m as never, hingePull(23, 13));
    expect(find(m, EDGE_HANDLE_TESTID)).not.toBeNull();
  });

  it('the delta pill sits at the moving vertex and reads the distance travelled', () => {
    const m = fakeMap();
    for (const s of [vertexPull(23, 14), hingePull(23, 14)]) {
      syncEdgeOverlay(m as never, s);
      const d = find(m, PULL_DELTA_TESTID)!;
      expect(d.textContent).toBe(formatDeltaM(5));
      const p = toScreen(at(23, 14));
      const { x, y } = EDGE_HIGHLIGHT_STYLE.deltaPillOffsetPx;
      expect(shift(d)[0]).toBeCloseTo(p.x + x, 2);
      expect(shift(d)[1]).toBeCloseTo(p.y + y, 2);
    }
    syncEdgeOverlay(m as never, apply(vertexPull(23, 14), { type: 'pullEnd' }));
    expect(find(m, PULL_DELTA_TESTID)).toBeNull();
  });

  it('At boundary shows only for a boundary clamp, outside the moving vertex, and the vertex border goes clamped', () => {
    const m = fakeMap();
    syncEdgeOverlay(m as never, vertexPull(23, 13));
    expect(find(m, AT_BOUNDARY_TESTID)).toBeNull();
    const far = vertexPull(300, 300);
    expect((far as { pull: { clamped: string } }).pull.clamped).toBe('boundary');
    syncEdgeOverlay(m as never, far);
    const pill = find(m, AT_BOUNDARY_TESTID)!;
    expect(pill.textContent).toBe(AT_BOUNDARY_TEXT);
    const v = toScreen((far as { ring: [number, number][] }).ring[2]);
    const gap = EDGE_HIGHLIGHT_STYLE.boundaryPillGapPx;
    const dx = shift(pill)[0] - v.x;
    const dy = shift(pill)[1] - v.y;
    expect(Math.hypot(dx, dy)).toBeCloseTo(gap, 3);
    expect(dx).toBeGreaterThan(0);
    expect(dy).toBeLessThan(0);
    expect(handles(m)[2].style.borderColor).toBe('rgb(179, 38, 30)');
    expect(handles(m)[1].style.borderColor).toBe('rgb(26, 115, 232)');
    syncEdgeOverlay(m as never, apply(far, { type: 'pullEnd' }));
    expect(find(m, AT_BOUNDARY_TESTID)).toBeNull();
    expect(handles(m)[2].style.borderColor).toBe('rgb(26, 115, 232)');
  });

  it('a hinge boundary clamp puts the pill outside the moving vertex too', () => {
    const m = fakeMap();
    const far = hingePull(300, 300);
    expect((far as { pull: { clamped: string } }).pull.clamped).toBe('boundary');
    syncEdgeOverlay(m as never, far);
    expect(find(m, AT_BOUNDARY_TESTID)).not.toBeNull();
  });

  it('a min-size clamp keeps no pill', () => {
    const m = fakeMap();
    const s = vertexPull(-40, -40, 2);
    expect((s as { pull: { clamped: string } }).pull.clamped).toBe('min-size');
    syncEdgeOverlay(m as never, s);
    expect(find(m, AT_BOUNDARY_TESTID)).toBeNull();
  });
});
