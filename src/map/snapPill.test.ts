// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { SNAP_MARK_TEXT } from '../lib/sketch/orthoSnap';
import type { SketchState } from '../lib/sketch/state';
import { at, ringAt } from '../lib/sketch/testGeo';
import { SKETCH_COLOURS } from '../theme';
import { setSketchData, SKETCH_SOURCE } from './sketch';
import { removeSnapPill, showSnapPill, SNAP_PILL_TESTID } from './snapPill';

function fakeMap() {
  const container = document.createElement('div');
  const setData = vi.fn();
  const map = {
    container,
    setData,
    getCanvasContainer: () => container,
    project: (p: [number, number]) => ({ x: p[0] * 1000, y: p[1] * 1000 }),
    unproject: (p: { x: number; y: number }) => ({ lng: p.x / 1000, lat: p.y / 1000 }),
    getLayer: () => undefined,
    getSource: (id: string) => (id === SKETCH_SOURCE ? { setData } : undefined),
  };
  return map;
}

const pillsIn = (map: ReturnType<typeof fakeMap>) => [...map.container.querySelectorAll(`[data-testid="${SNAP_PILL_TESTID}"]`)] as HTMLElement[];
const edge: [[number, number], [number, number]] = [at(-10, 8), at(30, 8)];
const drawing = { kind: 'drawing', buildingType: 't', mode: 'polyline', points: ringAt([[0, 0], [5, 0]]) } as unknown as SketchState;

describe('snap pill', () => {
  it('is a click-through pill: white 11px semibold on #6D28D9, padding 2px 6px, fully rounded', () => {
    const map = fakeMap();
    showSnapPill(map as never, [0.001, 0.002], 'perpendicular');
    const [pill] = pillsIn(map);
    expect(pill.textContent).toBe('perpendicular');
    expect(pill.style.pointerEvents).toBe('none');
    expect(pill.style.padding).toBe('2px 6px');
    expect(pill.style.borderRadius).toBe('999px');
    expect(pill.style.fontSize).toBe('11px');
    expect(pill.style.fontWeight).toBe('600');
    expect(pill.style.color).toBe('rgb(255, 255, 255)');
    expect(pill.style.background).toBe('rgb(109, 40, 217)');
    expect(SKETCH_COLOURS.snapPillBackground).toBe('#6D28D9');
  });

  it('uses the full words', () => {
    expect(SNAP_MARK_TEXT).toEqual({ perpendicular: 'perpendicular', parallel: 'parallel' });
  });

  it('is created once, then moved and relabelled on later calls', () => {
    const map = fakeMap();
    showSnapPill(map as never, [0.001, 0.002], 'perpendicular');
    const first = pillsIn(map)[0];
    const before = first.style.transform;
    showSnapPill(map as never, [0.004, 0.002], 'parallel');
    expect(pillsIn(map)).toEqual([first]);
    expect(first.textContent).toBe('parallel');
    expect(first.style.transform).not.toBe(before);
  });

  it('is removed on demand, and again is a no-op', () => {
    const map = fakeMap();
    showSnapPill(map as never, [0, 0], 'parallel');
    removeSnapPill(map as never);
    expect(pillsIn(map)).toEqual([]);
    expect(() => removeSnapPill(map as never)).not.toThrow();
  });
});

describe('setSketchData drives the pill', () => {
  it('shows it at the snapped cursor while locked and removes it when the lock goes, Alt disables it, or the sketch is cancelled', () => {
    const map = fakeMap();
    setSketchData(map as never, drawing, at(5, 8), { kind: 'perpendicular', edge });
    expect(pillsIn(map)).toHaveLength(1);
    expect(pillsIn(map)[0].textContent).toBe('perpendicular');
    setSketchData(map as never, drawing, at(6, 8), { kind: 'parallel', edge });
    expect(pillsIn(map)).toHaveLength(1);
    expect(pillsIn(map)[0].textContent).toBe('parallel');
    setSketchData(map as never, drawing, at(6, 8), { kind: null, edge: null });
    expect(pillsIn(map)).toEqual([]);
    setSketchData(map as never, drawing, at(5, 8), { kind: 'parallel', edge });
    setSketchData(map as never, { kind: 'idle', buildingType: 't', mode: 'polyline' } as SketchState, null, null);
    expect(pillsIn(map)).toEqual([]);
  });

  it('shows no pill without a cursor or in freehand, and makes no fetch', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const map = fakeMap();
    setSketchData(map as never, drawing, null, { kind: 'parallel', edge });
    setSketchData(map as never, { ...drawing, mode: 'freehand' } as SketchState, at(5, 8), { kind: 'parallel', edge });
    expect(pillsIn(map)).toEqual([]);
    setSketchData(map as never, drawing, at(5, 8), { kind: 'parallel', edge });
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
