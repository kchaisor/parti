import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { BUILDING_TYPES } from '../lib/sketch/buildingTypes';
import { startsPull } from '../lib/sketch/keys';
import { measureSketch } from '../lib/sketch/measure';
import { dragVertexTarget } from '../lib/sketch/pushPull';
import { initialSketch, sketchReducer, type SketchAction, type SketchState } from '../lib/sketch/state';
import { at, parcelRect } from '../lib/sketch/testGeo';
import { localProjector } from '../lib/sketch/projection';
import { ORIGIN } from '../lib/sketch/testGeo';
import type { RingHidden } from '../lib/sketch/facing';
import { attachParcelHover, type HoverMap } from './hover';
import { massCollection } from './mass';
import { attachRhinoNav, type NavMapHost } from './rhinoNav';
import { sketchCollection } from './sketch';
import { EDGE_HIGHLIGHT_CASING_LAYER, EDGE_HIGHLIGHT_LAYER, EDGE_HIGHLIGHT_SOURCE, addPullEdgeLayers, attachPullEdge, casingOpacityExpression, casingWidthExpression, edgeHighlightCollection, toneColourExpression, toneOpacityExpression, toneWidthExpression, type PullMap } from './pullEdge';
import { EDGE_HIGHLIGHT_COLOURS, EDGE_HIGHLIGHT_STYLE } from '../theme';
import { PUSH_PULL_BOUNDARY_CLEARANCE_M } from '../lib/sketch/tolerances';

const TYPE = BUILDING_TYPES[0].id;
const rectPts = [at(0, 0), at(20, 0), at(20, 10), at(0, 10)];
const drawn: SketchAction[] = [{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, ...rectPts.map((point): SketchAction => ({ type: 'addVertex', point })), { type: 'finish' }];
const confirmedState = () => [...drawn, { type: 'confirm' } as SketchAction].reduce(sketchReducer, initialSketch);
type Closed = Extract<SketchState, { kind: 'closed' }>;
const parcel = parcelRect(-5, -5, 40, 20);

const PX_PER_M = 10;
const { project: toM, unproject: fromM } = localProjector(ORIGIN);
const toScreen = (p: [number, number]) => {
  const [x, y] = toM(p);
  return { x: 400 + x * PX_PER_M, y: 300 - y * PX_PER_M };
};
const fromScreen = ([x, y]: [number, number]) => {
  const [lng, lat] = fromM([(x - 400) / PX_PER_M, (300 - y) / PX_PER_M]);
  return { lng, lat };
};

class FakeTarget {
  listeners = new Map<string, Set<(e: Event) => void>>();
  addEventListener(t: string, f: (e: Event) => void) {
    if (!this.listeners.has(t)) this.listeners.set(t, new Set());
    this.listeners.get(t)!.add(f);
  }
  removeEventListener(t: string, f: (e: Event) => void) {
    this.listeners.get(t)?.delete(f);
  }
  count() {
    return [...this.listeners.values()].reduce((n, s) => n + s.size, 0);
  }
  fire(t: string, e: Record<string, unknown> = {}) {
    const ev = { ...e, preventDefault: () => undefined } as unknown as Event;
    this.listeners.get(t)?.forEach((f) => f(ev));
  }
}

function setup(initial: SketchState = confirmedState(), getHidden?: () => RingHidden | null) {
  let state = initial;
  const dispatched: SketchAction[] = [];
  const dispatch = (a: SketchAction) => {
    dispatched.push(a);
    state = sketchReducer(state, a);
  };
  const mapHandlers = new Map<string, (e: never) => void>();
  const layerHandlers = new Map<string, (e: never) => void>();
  const featureState = vi.fn();
  const canvas = { style: { cursor: '' } };
  const container = Object.assign(new FakeTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0 }) });
  const source = { setData: vi.fn() };
  const dragPan = { enable: vi.fn(), disable: vi.fn() };
  const map = {
    on: (t: string, a: string | ((e: never) => void), b?: (e: never) => void) => (typeof a === 'string' ? layerHandlers.set(t, b!) : mapHandlers.set(t, a)),
    setFeatureState: featureState,
    off: (t: string) => mapHandlers.delete(t),
    project: (p: [number, number]) => toScreen(p),
    unproject: (p: [number, number]) => fromScreen(p),
    getCanvas: () => canvas,
    getCanvasContainer: () => container,
    getSource: () => source,
    dragPan,
  } as unknown as PullMap & { dragRotate: { disable(): void } };
  const win = new FakeTarget();
  const handle = attachPullEdge({ map, getState: () => state, getParcel: () => parcel, getHidden, dispatch, win });
  const mouse = (x: number, y: number, extra: Record<string, unknown> = {}) => ({ point: { x, y }, lngLat: fromScreen([x, y]), originalEvent: { button: 0, ...extra } });
  const down = (x: number, y: number, extra: Record<string, unknown> = {}) => (mapHandlers.get('mousedown') as (e: unknown) => void)(mouse(x, y, extra));
  const hover = (x: number, y: number, extra: Record<string, unknown> = {}) => (mapHandlers.get('mousemove') as (e: unknown) => void)(mouse(x, y, extra));
  const winMove = (x: number, y: number) => win.fire('mousemove', { clientX: x, clientY: y });
  return { get state() { return state as Closed; }, layerHandlers, featureState, dispatched, canvas, container, source, dragPan, win, handle, map, mapHandlers, down, hover, winMove, dispatch };
}
const rightEdgeScreen = toScreen(at(20, 5));
const pulls = (h: ReturnType<typeof setup>) => h.dispatched.filter((a) => a.type.startsWith('pull'));

describe('startsPull', () => {
  it('needs the primary button with no modifier', () => {
    expect(startsPull({ button: 0 })).toBe(true);
    expect(startsPull({})).toBe(true);
    for (const m of ['ctrlKey', 'shiftKey', 'metaKey', 'altKey']) expect(startsPull({ button: 0, [m]: true })).toBe(false);
    expect(startsPull({ button: 2 })).toBe(false);
    expect(startsPull({ button: 1 })).toBe(false);
    expect(startsPull(undefined)).toBe(true);
  });
});

describe('attachPullEdge: starting a pull', () => {
  it('left mousedown on an edge starts the pull and disables drag pan', () => {
    const h = setup();
    h.down(rightEdgeScreen.x + 3, rightEdgeScreen.y);
    expect(h.dragPan.disable).toHaveBeenCalledTimes(1);
    expect(h.state.pull).toMatchObject({ kind: 'parallel', edge: 1 });
    expect(h.canvas.style.cursor).toBe('grabbing');
  });

  it('a left mousedown away from every edge keeps today’s behaviour: no pull, drag pan left alone', () => {
    const h = setup();
    h.down(400 + 100, 300 - 50);
    expect(pulls(h)).toEqual([]);
    expect(h.dragPan.disable).not.toHaveBeenCalled();
  });

  it('never starts for the right or middle button, or with ctrl, shift, meta or alt', () => {
    const h = setup();
    for (const extra of [{ button: 2 }, { button: 1 }, { ctrlKey: true }, { shiftKey: true }, { metaKey: true }, { altKey: true }]) {
      h.down(rightEdgeScreen.x, rightEdgeScreen.y, extra);
    }
    expect(pulls(h)).toEqual([]);
    expect(h.dragPan.disable).not.toHaveBeenCalled();
    expect(h.state.pull).toBeUndefined();
  });

  it('does not start before Confirm', () => {
    const h = setup([...drawn].reduce(sketchReducer, initialSketch));
    h.down(rightEdgeScreen.x, rightEdgeScreen.y);
    expect(pulls(h)).toEqual([]);
    expect(h.dragPan.disable).not.toHaveBeenCalled();
  });
});

describe('attachPullEdge: during and after a pull', () => {
  it('window mousemove updates the ring live, mouseup commits and re-enables drag pan', () => {
    const h = setup();
    h.down(rightEdgeScreen.x, rightEdgeScreen.y);
    h.winMove(rightEdgeScreen.x + 40, rightEdgeScreen.y + 7);
    expect(h.state.pull!.offsetM).toBeCloseTo(4, 3);
    h.winMove(rightEdgeScreen.x + 50, rightEdgeScreen.y);
    expect(h.state.pull!.offsetM).toBeCloseTo(5, 3);
    h.win.fire('mouseup', { button: 0 });
    expect(h.state.pull).toBeUndefined();
    expect(h.state.selectedEdge).toBe(1);
    expect(h.dragPan.enable).toHaveBeenCalledTimes(1);
    expect(h.canvas.style.cursor).toBe('');
    const ringAfter = h.state.ring;
    h.winMove(rightEdgeScreen.x + 200, rightEdgeScreen.y);
    expect(h.state.ring).toEqual(ringAfter);
  });

  it('Escape cancels back to the start ring and re-enables drag pan', () => {
    const h = setup();
    const start = h.state.ring;
    h.down(rightEdgeScreen.x, rightEdgeScreen.y);
    h.winMove(rightEdgeScreen.x + 40, rightEdgeScreen.y);
    h.win.fire('keydown', { key: 'Escape' });
    expect(h.state.ring).toEqual(start);
    expect(h.state.pull).toBeUndefined();
    expect(h.dragPan.enable).toHaveBeenCalledTimes(1);
  });

  it('window blur cancels and re-enables drag pan', () => {
    const h = setup();
    const start = h.state.ring;
    h.down(rightEdgeScreen.x, rightEdgeScreen.y);
    h.winMove(rightEdgeScreen.x + 40, rightEdgeScreen.y);
    h.win.fire('blur');
    expect(h.state.ring).toEqual(start);
    expect(h.dragPan.enable).toHaveBeenCalledTimes(1);
  });

  it('Escape without a pull deselects the edge', () => {
    const h = setup();
    h.down(rightEdgeScreen.x, rightEdgeScreen.y);
    h.win.fire('mouseup', { button: 0 });
    expect(h.state.selectedEdge).toBe(1);
    h.win.fire('keydown', { key: 'Escape' });
    expect(h.state.selectedEdge).toBeUndefined();
    h.win.fire('keydown', { key: 'a' });
  });

  it('a right-button mouseup does not end a pull and a right button held mid-pull freezes it', () => {
    const h = setup();
    h.down(rightEdgeScreen.x, rightEdgeScreen.y);
    h.winMove(rightEdgeScreen.x + 20, rightEdgeScreen.y);
    h.win.fire('mousedown', { button: 2 });
    h.winMove(rightEdgeScreen.x + 90, rightEdgeScreen.y);
    expect(h.state.pull!.offsetM).toBeCloseTo(2, 3);
    h.win.fire('mouseup', { button: 2 });
    expect(h.state.pull).toBeDefined();
    expect(h.dragPan.enable).not.toHaveBeenCalled();
    h.winMove(rightEdgeScreen.x + 30, rightEdgeScreen.y);
    expect(h.state.pull!.offsetM).toBeCloseTo(3, 3);
    h.win.fire('mouseup', { button: 0 });
    expect(h.state.pull).toBeUndefined();
  });

  it('clamps at the parcel boundary and reports it', () => {
    const h = setup();
    h.down(rightEdgeScreen.x, rightEdgeScreen.y);
    h.winMove(rightEdgeScreen.x + 5000, rightEdgeScreen.y);
    expect(h.state.pull).toMatchObject({ clamped: 'boundary' });
    expect(h.state.pull!.offsetM).toBeCloseTo(20 - PUSH_PULL_BOUNDARY_CLEARANCE_M, 3);
  });

  it('detach removes every listener and releases drag pan mid-pull', () => {
    const h = setup();
    expect(h.win.count()).toBeGreaterThan(0);
    h.down(rightEdgeScreen.x, rightEdgeScreen.y);
    h.handle.detach();
    expect(h.win.count()).toBe(0);
    expect(h.mapHandlers.size).toBe(0);
    expect(h.dragPan.enable).toHaveBeenCalledTimes(1);
    expect(h.state.pull).toBeUndefined();
  });
});

describe('attachPullEdge: hover', () => {
  it('shows a grab cursor and a hover highlight over an edge, and restores both on leave', () => {
    const h = setup();
    h.hover(rightEdgeScreen.x + 4, rightEdgeScreen.y);
    expect(h.canvas.style.cursor).toBe('ew-resize');
    const last = () => h.source.setData.mock.calls.at(-1)![0] as ReturnType<typeof edgeHighlightCollection>;
    expect(last().features).toHaveLength(1);
    expect(last().features[0].properties).toMatchObject({ tone: 'hover', edge: 1 });
    h.hover(rightEdgeScreen.x + 100, rightEdgeScreen.y);
    expect(h.canvas.style.cursor).toBe('');
    expect(last().features).toHaveLength(0);
  });

  it('the hover cursor follows the edge normal: ew-resize on the vertical side edges, ns-resize on the horizontal ones', () => {
    const h = setup();
    const bottom = toScreen(at(10, 0));
    const top = toScreen(at(10, 10));
    const left = toScreen(at(0, 5));
    h.hover(rightEdgeScreen.x, rightEdgeScreen.y);
    expect(h.canvas.style.cursor).toBe('ew-resize');
    h.hover(left.x, left.y);
    expect(h.canvas.style.cursor).toBe('ew-resize');
    h.hover(bottom.x, bottom.y);
    expect(h.canvas.style.cursor).toBe('ns-resize');
    h.hover(top.x, top.y);
    expect(h.canvas.style.cursor).toBe('ns-resize');
  });

  it('hover shows no casing: the hover feature gets zero casing width and opacity from the layer expressions', () => {
    expect(casingWidthExpression).toEqual(['match', ['get', 'tone'], 'clamped', EDGE_HIGHLIGHT_STYLE.casingWidth, 'hover', 0, EDGE_HIGHLIGHT_STYLE.casingWidth]);
    expect(casingOpacityExpression).toEqual(['match', ['get', 'tone'], 'clamped', EDGE_HIGHLIGHT_STYLE.casingOpacity, 'hover', 0, EDGE_HIGHLIGHT_STYLE.casingOpacity]);
  });

  it('does not hover with a modifier held, before Confirm, or touch the cursor when not editable', () => {
    const h = setup();
    h.hover(rightEdgeScreen.x, rightEdgeScreen.y, { shiftKey: true });
    expect(h.canvas.style.cursor).toBe('');
    const draft = setup([...drawn].reduce(sketchReducer, initialSketch));
    draft.canvas.style.cursor = 'crosshair';
    draft.hover(rightEdgeScreen.x, rightEdgeScreen.y);
    draft.handle.sync();
    expect(draft.canvas.style.cursor).toBe('crosshair');
  });

  it('hover never dispatches', () => {
    const h = setup();
    h.hover(rightEdgeScreen.x, rightEdgeScreen.y);
    expect(h.dispatched).toEqual([]);
  });
});

describe('Rhino navigation is unaffected', () => {
  it('attach and detach of both coexist, and a right-drag orbits without touching the pull', () => {
    const win = new FakeTarget();
    const canvas = Object.assign(new FakeTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0 }) });
    let rotateDisabled = 0;
    const cam = { bearing: 0, pitch: 30 };
    const nav = {
      getCenter: () => ({ lng: ORIGIN[0], lat: ORIGIN[1] }),
      getZoom: () => 17,
      getBearing: () => cam.bearing,
      getPitch: () => cam.pitch,
      getMinZoom: () => 2,
      getMaxZoom: () => 20,
      getMinPitch: () => 0,
      getMaxPitch: () => 70,
      project: toScreen as never,
      unproject: (p: [number, number]) => fromScreen(p),
      jumpTo: (o: { bearing?: number; pitch?: number }) => Object.assign(cam, o),
      dragRotate: { disable: () => rotateDisabled++ },
      getCanvasContainer: () => canvas,
    } as unknown as NavMapHost;
    const detachNav = attachRhinoNav(nav, win);
    const h = setup();
    expect(rotateDisabled).toBe(1);
    const before = canvas.count();
    canvas.fire('mousedown', { button: 2, clientX: 100, clientY: 100 });
    win.fire('mousemove', { clientX: 150, clientY: 100 });
    expect(cam.bearing).not.toBe(0);
    expect(h.dispatched).toEqual([]);
    detachNav();
    expect(canvas.count()).toBe(0);
    expect(before).toBeGreaterThan(0);
    h.handle.detach();
  });

  it('only rhinoNav owns right-drag: the pull module never touches dragRotate, the context menu or rhinoNav', () => {
    const pull = readFileSync(join(__dirname, 'pullEdge.ts'), 'utf8');
    const nav = readFileSync(join(__dirname, 'rhinoNav.ts'), 'utf8');
    for (const word of ['dragRotate', 'contextmenu', 'rhinoNav', 'jumpTo']) expect(pull).not.toContain(word);
    expect(nav).not.toContain('pullEdge');
    expect(nav).toContain('map.dragRotate.disable()');
  });

  it('every pull handler is guarded by isPrimaryButton or startsPull', () => {
    const pull = readFileSync(join(__dirname, 'pullEdge.ts'), 'utf8');
    expect(pull).toContain('isPrimaryButton');
    expect(pull).toContain('startsPull(e.originalEvent)');
    expect(pull.match(/isPrimaryButton\(/g)!.length).toBeGreaterThanOrEqual(2);
  });
});

describe('edge highlight data', () => {
  const selected = () => sketchReducer(confirmedState(), { type: 'selectEdge', edge: 2 });

  it('has a feature for the selected edge only once confirmed', () => {
    const c = edgeHighlightCollection(selected(), null);
    expect(c.features).toHaveLength(1);
    expect(c.features[0]).toMatchObject({ properties: { tone: 'selected', edge: 2 }, geometry: { type: 'LineString', coordinates: [at(20, 10), at(0, 10)] } });
    expect(edgeHighlightCollection(confirmedState(), null).features).toEqual([]);
    expect(edgeHighlightCollection(initialSketch, 1).features).toEqual([]);
    const draft = [...drawn].reduce(sketchReducer, initialSketch);
    expect(edgeHighlightCollection(draft, 1).features).toEqual([]);
  });

  it('shows hover on another edge, not on the selected one and not during a pull', () => {
    expect(edgeHighlightCollection(selected(), 0).features.map((f) => f.properties.tone)).toEqual(['selected', 'hover']);
    expect(edgeHighlightCollection(selected(), 2).features).toHaveLength(1);
    const pulling = sketchReducer(selected(), { type: 'pullStart', edge: 2, point: at(10, 10) });
    expect(edgeHighlightCollection(pulling, 0).features).toHaveLength(1);
  });

  it('the clamped flag switches the tone and follows the dragged ring', () => {
    const start = sketchReducer(confirmedState(), { type: 'pullStart', edge: 1, point: at(20, 5) });
    const free = sketchReducer(start, { type: 'pullMove', point: at(23, 5), parcel });
    const clamped = sketchReducer(start, { type: 'pullMove', point: at(300, 5), parcel });
    expect(edgeHighlightCollection(free, null).features[0].properties.tone).toBe('selected');
    expect(edgeHighlightCollection(clamped, null).features[0].properties.tone).toBe('clamped');
    expect(edgeHighlightCollection(free, null).features[0].geometry.coordinates[0][0]).toBeCloseTo(at(23, 0)[0], 9);
    const minSize = sketchReducer(start, { type: 'pullMove', point: at(-300, 5), parcel });
    expect(edgeHighlightCollection(minSize, null).features[0].properties.tone).toBe('clamped');
  });

  it('the colour expression maps each tone to its own theme colour', () => {
    expect(toneColourExpression).toEqual(['match', ['get', 'tone'], 'clamped', EDGE_HIGHLIGHT_COLOURS.clamped, 'hover', EDGE_HIGHLIGHT_COLOURS.hover, EDGE_HIGHLIGHT_COLOURS.selected]);
    expect(toneWidthExpression).toEqual(['match', ['get', 'tone'], 'clamped', 4, 'hover', 3, 4]);
    expect(toneOpacityExpression).toEqual(['match', ['get', 'tone'], 'clamped', 1, 'hover', 0.5, 1]);
    expect(EDGE_HIGHLIGHT_COLOURS.clamped).not.toBe(EDGE_HIGHLIGHT_COLOURS.selected);
  });
});

describe('addPullEdgeLayers', () => {
  function layered() {
    const sources = new Set<string>();
    const layers: { id: string; paint: Record<string, unknown>; type: string }[] = [];
    return {
      layers,
      getSource: (id: string) => (sources.has(id) ? {} : undefined),
      getLayer: (id: string) => layers.find((l) => l.id === id),
      addSource: vi.fn((id: string) => sources.add(id)),
      addLayer: vi.fn((l: { id: string; paint: Record<string, unknown>; type: string }) => layers.push(l)),
    };
  }

  it('adds a data-driven white casing under a data-driven line, both on top, idempotently', () => {
    const map = layered();
    addPullEdgeLayers(map);
    addPullEdgeLayers(map);
    expect(map.addSource).toHaveBeenCalledTimes(1);
    expect(map.layers.map((l) => l.id)).toEqual([EDGE_HIGHLIGHT_CASING_LAYER, EDGE_HIGHLIGHT_LAYER]);
    expect(map.addLayer.mock.calls.every((c) => c.length === 1)).toBe(true);
    const [casing, line] = map.layers;
    expect(casing.paint['line-color']).toBe('#FFFFFF');
    expect(casing.paint['line-width']).toBe(casingWidthExpression);
    expect(casing.paint['line-opacity']).toBe(casingOpacityExpression);
    expect(line.paint['line-width']).toBe(toneWidthExpression);
    expect(line.paint['line-opacity']).toBe(toneOpacityExpression);
    expect(line.paint['line-color']).toBe(toneColourExpression);
    expect(EDGE_HIGHLIGHT_SOURCE).toBe('edge-highlight');
  });
});

describe('labels and mass follow the dragged ring', () => {
  it('edge labels and mass blocks are derived from state.ring, live during the pull', () => {
    const start = sketchReducer(confirmedState(), { type: 'pullStart', edge: 1, point: at(20, 5) });
    const moved = sketchReducer(start, { type: 'pullMove', point: at(26, 5), parcel });
    const texts = (s: SketchState) => sketchCollection(s, null).features.filter((f) => f.properties.role === 'edgelabel').map((f) => f.properties.text);
    expect(texts(start)).toEqual(['20.0 m', '20.0 m', '10.0 m']);
    expect(texts(moved)).toEqual(['26.0 m', '26.0 m', '10.0 m']);
    const ring = (moved as Closed).ring;
    const mass = massCollection([ring], 4, 3);
    expect(mass.features).toHaveLength(4);
    expect(mass.features[0].geometry.coordinates[0][1]).toEqual(ring[1]);
    expect(mass.features[0].geometry.coordinates[0][1][0]).toBeCloseTo(at(26, 0)[0], 9);
  });

  const labelEdges = (s: SketchState) => sketchCollection(s, null).features.filter((f) => f.properties.role === 'edgelabel').map((f) => f.properties.text);
  const selectedEdge1 = () => sketchReducer(confirmedState(), { type: 'selectEdge', edge: 1 });

  it('a normal confirmed ring hides the pulled edge label during a parallel pull and brings it back, selected, on pullEnd', () => {
    const start = sketchReducer(selectedEdge1(), { type: 'pullStart', edge: 1, point: at(20, 5) });
    const moved = sketchReducer(start, { type: 'pullMove', point: at(26, 5), parcel });
    expect(labelEdges(moved)).toEqual(['26.0 m', '26.0 m', '10.0 m']);
    const ended = sketchReducer(moved, { type: 'pullEnd' });
    expect(labelEdges(ended)).toEqual(['26.0 m', '10.0 m', '26.0 m', '10.0 m']);
    expect(sketchReducer(moved, { type: 'pullCancel' })).toMatchObject({ kind: 'closed' });
    expect(labelEdges(sketchReducer(moved, { type: 'pullCancel' }))).toHaveLength(4);
  });

  it('a hinge hides the hinged edge label and a corner drag hides both incident labels', () => {
    const hinge = sketchReducer(selectedEdge1(), { type: 'pullStart', kind: 'hinge', edge: 1, vertex: 1, point: at(20, 0) });
    expect(labelEdges(hinge)).toHaveLength(3);
    const corner = sketchReducer(confirmedState(), { type: 'pullStart', kind: 'vertex', vertex: 0, point: at(0, 0) });
    expect(labelEdges(corner)).toEqual(['10.0 m', '20.0 m']);
  });

  it('a short edge still hides its label', async () => {
    const { visibleEdgeLabels, edgeLabels } = await import('../lib/sketch/edgeLabels');
    const labels = edgeLabels([at(0, 0), at(20, 0), at(20, 1), at(0, 1)], null, true);
    const visible = visibleEdgeLabels(labels, toScreen as never);
    expect(visible.map((l) => l.text)).toEqual(['20.0 m', '20.0 m']);
  });
});

describe('attachPullEdge: corner, hinge and parallel gestures', () => {
  const corner = (i: number) => toScreen(rectPts[i]);
  const startRing = () => (confirmedState() as Closed).ring;
  const lastData = (h: ReturnType<typeof setup>) => h.source.setData.mock.calls.at(-1)![0] as ReturnType<typeof edgeHighlightCollection>;

  it('a corner drag moves only that vertex, with move on hover and grabbing while dragging', () => {
    const h = setup();
    const c = corner(1);
    h.hover(c.x + 3, c.y - 2);
    expect(h.canvas.style.cursor).toBe('move');
    h.down(c.x + 3, c.y - 2);
    expect(h.state.pull).toMatchObject({ kind: 'vertex', vertex: 1 });
    expect(h.canvas.style.cursor).toBe('grabbing');
    expect(h.dragPan.disable).toHaveBeenCalledTimes(1);
    h.winMove(c.x + 30, c.y + 30);
    const ring = h.state.ring;
    const grab = fromScreen([c.x + 3, c.y - 2]);
    const cur = fromScreen([c.x + 30, c.y + 30]);
    const target = dragVertexTarget(startRing(), 1, [grab.lng, grab.lat], [cur.lng, cur.lat]);
    expect(ring[1][0]).toBeCloseTo(target[0], 8);
    expect(ring[1][1]).toBeCloseTo(target[1], 8);
    for (const k of [0, 2, 3]) expect(ring[k]).toEqual(startRing()[k]);
    h.win.fire('mouseup', { button: 0 });
    expect(h.state.pull).toBeUndefined();
    expect(h.state.selectedVertex).toBe(1);
    expect(h.dragPan.enable).toHaveBeenCalledTimes(1);
  });

  it('a hover on a corner shows no edge highlight; the selected vertex highlights both adjacent edges', () => {
    const h = setup();
    const c = corner(1);
    h.hover(c.x, c.y);
    expect(lastData(h).features).toHaveLength(0);
    h.down(c.x, c.y);
    h.winMove(c.x + 20, c.y + 10);
    expect(lastData(h).features.map((f) => f.properties.edge).sort()).toEqual([0, 1]);
    h.win.fire('mouseup', { button: 0 });
    expect(lastData(h).features.map((f) => f.properties.tone)).toEqual(['selected', 'selected']);
  });

  it('an end-zone drag hinges: crosshair on hover, one vertex moves, the pivot stays fixed and the edge goes off-parallel', () => {
    const h = setup();
    const near = { x: corner(1).x, y: corner(1).y - 25 };
    h.hover(near.x + 3, near.y);
    expect(h.canvas.style.cursor).toBe('crosshair');
    expect(lastData(h).features[0].properties).toMatchObject({ tone: 'hover', edge: 1 });
    h.down(near.x + 3, near.y);
    expect(h.state.pull).toMatchObject({ kind: 'hinge', edge: 1, vertex: 1, pivot: 2 });
    h.winMove(near.x + 40, near.y + 10);
    const ring = h.state.ring;
    expect(ring[2]).toEqual(startRing()[2]);
    for (const k of [0, 3]) expect(ring[k]).toEqual(startRing()[k]);
    expect(ring[1]).not.toEqual(startRing()[1]);
    const a = toScreen(ring[1]);
    const b = toScreen(ring[2]);
    expect(Math.abs(a.x - b.x)).toBeGreaterThan(5);
    expect(h.state.selectedEdge).toBe(1);
  });

  it('the far end-zone of an edge hinges the other vertex', () => {
    const h = setup();
    const far = { x: corner(2).x, y: corner(2).y + 25 };
    h.down(far.x, far.y);
    expect(h.state.pull).toMatchObject({ kind: 'hinge', edge: 1, vertex: 2, pivot: 1 });
  });

  it('a mid-body drag is still a parallel pull: only the two edge endpoints move', () => {
    const h = setup();
    h.down(rightEdgeScreen.x, rightEdgeScreen.y);
    expect(h.state.pull).toMatchObject({ kind: 'parallel', edge: 1 });
    h.winMove(rightEdgeScreen.x + 30, rightEdgeScreen.y);
    const ring = h.state.ring;
    expect(ring[0]).toEqual(startRing()[0]);
    expect(ring[3]).toEqual(startRing()[3]);
    expect(ring[1][0]).toBeCloseTo(at(23, 0)[0], 8);
    expect(ring[2][0]).toBeCloseTo(at(23, 10)[0], 8);
  });

  it('the panel never reads outside: a far corner and hinge drag clamp with At boundary data', () => {
    for (const startAt of [{ x: corner(2).x, y: corner(2).y }, { x: corner(2).x, y: corner(2).y + 25 }]) {
      const h = setup();
      h.down(startAt.x, startAt.y);
      h.winMove(startAt.x + 5000, startAt.y - 5000);
      expect(h.state.pull!.clamped).toBe('boundary');
      expect(measureSketch(h.state.ring, true, parcel)!.within).toBe(true);
    }
  });

  it('Escape and blur mid-drag restore the start ring for corner and hinge pulls', () => {
    for (const cancel of [() => 'esc', () => 'blur']) {
      const h = setup();
      const c = corner(2);
      h.down(c.x, c.y);
      h.winMove(c.x + 30, c.y - 20);
      expect(h.state.ring).not.toEqual(startRing());
      if (cancel() === 'esc') h.win.fire('keydown', { key: 'Escape' });
      else h.win.fire('blur');
      expect(h.state.ring).toEqual(startRing());
      expect(h.state.pull).toBeUndefined();
      expect(h.dragPan.enable).toHaveBeenCalledTimes(1);
    }
  });

  it('Escape without a gesture clears an edge or a vertex selection', () => {
    const h = setup();
    const c = corner(0);
    h.down(c.x, c.y);
    h.win.fire('mouseup', { button: 0 });
    expect(h.state.selectedVertex).toBe(0);
    h.win.fire('keydown', { key: 'Escape' });
    expect(h.state.selectedVertex).toBeUndefined();
    expect(h.state.selectedEdge).toBeUndefined();
  });

  it('right-button and modified presses on a corner or an end-zone start nothing, and the pointer stays free to pan', () => {
    const h = setup();
    const c = corner(1);
    for (const extra of [{ button: 2 }, { button: 1 }, { shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
      h.down(c.x, c.y, extra);
      h.down(c.x, c.y - 25, extra);
    }
    expect(pulls(h)).toEqual([]);
    expect(h.dragPan.disable).not.toHaveBeenCalled();
  });

  it('a second press mid-gesture is ignored and an off-geometry left press starts nothing', () => {
    const h = setup();
    const c = corner(1);
    h.down(c.x, c.y);
    h.down(corner(2).x, corner(2).y);
    expect(pulls(h).filter((a) => a.type === 'pullStart')).toHaveLength(1);
    expect(h.state.pull).toMatchObject({ vertex: 1 });
    const off = setup();
    off.down(500, 250);
    expect(pulls(off)).toEqual([]);
    expect(off.dragPan.disable).not.toHaveBeenCalled();
  });

  it('a parallel edge refused by canPushPullEdge still lets its corners and end-zones be edited', () => {
    const spike = { ...(confirmedState() as Closed), ring: [at(0, 0), at(10, 0), at(20, 0), at(10, 10)] };
    const h = setup(spike);
    const mid = toScreen(at(15, 0));
    h.down(mid.x, mid.y);
    expect(pulls(h)).toEqual([]);
    const corner1 = toScreen(at(10, 0));
    h.down(corner1.x, corner1.y);
    expect(h.state.pull).toMatchObject({ kind: 'vertex', vertex: 1 });
  });

  it('Redraw still works after a vertex edit and clears the cursor', () => {
    const h = setup();
    const c = corner(1);
    h.down(c.x, c.y);
    h.winMove(c.x + 10, c.y + 10);
    h.win.fire('mouseup', { button: 0 });
    h.hover(c.x + 10, c.y + 10);
    h.handle.sync();
    h.dispatch({ type: 'redraw' });
    expect(h.state.kind).toBe('idle');
    h.handle.sync();
    expect(h.canvas.style.cursor).toBe('');
  });

  it('dispatches the explicit kind for each gesture', () => {
    const h = setup();
    h.down(corner(1).x, corner(1).y);
    h.win.fire('mouseup', { button: 0 });
    h.down(rightEdgeScreen.x, rightEdgeScreen.y);
    h.win.fire('mouseup', { button: 0 });
    h.down(corner(2).x, corner(2).y + 25);
    const starts = h.dispatched.filter((a) => a.type === 'pullStart');
    expect(starts.map((a) => (a as { kind: string }).kind)).toEqual(['vertex', 'parallel', 'hinge']);
  });
});

describe('parcel hover is locked for the whole edit gesture', () => {
  const corner = (i: number) => toScreen(rectPts[i]);
  const attachHover = (h: ReturnType<typeof setup>) => attachParcelHover(h.map as unknown as HoverMap, 'parcels', 'parcels-fill');
  const overParcel = (h: ReturnType<typeof setup>, id: string) => (h.layerHandlers.get('mousemove') as (e: unknown) => void)({ features: [{ id }] });
  const hoverStates = (h: ReturnType<typeof setup>) => h.featureState.mock.calls.map(([t, s]) => `${t.id}:${s.hover}`);

  const starts: [string, (h: ReturnType<typeof setup>) => void][] = [
    ['corner', (h) => h.down(corner(1).x + 2, corner(1).y)],
    ['hinge', (h) => h.down(corner(1).x, corner(1).y - 25)],
    ['parallel', (h) => h.down(rightEdgeScreen.x, rightEdgeScreen.y)],
  ];

  for (const [name, press] of starts) {
    it(`a ${name} press locks, clears the current hover, and neighbour moves set nothing until the release`, () => {
      const h = setup();
      attachHover(h);
      overParcel(h, 'a');
      expect(hoverStates(h)).toEqual(['a:true']);
      press(h);
      expect(h.state.pull?.kind).toBe(name === 'corner' ? 'vertex' : name);
      expect(hoverStates(h)).toEqual(['a:true', 'a:false']);
      h.canvas.style.cursor = 'grabbing';
      overParcel(h, 'b');
      expect(hoverStates(h)).toEqual(['a:true', 'a:false']);
      expect(h.canvas.style.cursor).toBe('grabbing');
      h.win.fire('mouseup', { button: 0 });
      overParcel(h, 'b');
      expect(hoverStates(h)).toEqual(['a:true', 'a:false', 'b:true']);
    });
  }

  it('Escape, blur and detach each unlock', () => {
    for (const end of [(h: ReturnType<typeof setup>) => h.win.fire('keydown', { key: 'Escape' }), (h: ReturnType<typeof setup>) => h.win.fire('blur'), (h: ReturnType<typeof setup>) => h.handle.detach()]) {
      const h = setup();
      attachHover(h);
      starts[0][1](h);
      overParcel(h, 'b');
      expect(hoverStates(h)).toEqual([]);
      end(h);
      overParcel(h, 'b');
      expect(hoverStates(h)).toEqual(['b:true']);
    }
  });

  it('a right-button, modified or off-geometry press does not lock', () => {
    const h = setup();
    attachHover(h);
    h.down(corner(1).x, corner(1).y, { button: 2 });
    h.down(corner(1).x, corner(1).y, { shiftKey: true });
    h.down(400 + 100, 300 - 50);
    expect(pulls(h)).toEqual([]);
    overParcel(h, 'b');
    expect(hoverStates(h)).toEqual(['b:true']);
  });
});

describe('hidden edges and corners behind the mass', () => {
  const hiddenRight: RingHidden = { edges: [false, true, false, false], vertices: [false, false, false, false] };

  it('a hidden edge takes no hover, no cursor and no pull, while a visible one still does', () => {
    const h = setup(confirmedState(), () => hiddenRight);
    h.hover(rightEdgeScreen.x + 4, rightEdgeScreen.y);
    expect(h.canvas.style.cursor).toBe('');
    const last = () => h.source.setData.mock.calls.at(-1)?.[0] as ReturnType<typeof edgeHighlightCollection> | undefined;
    expect(last()?.features ?? []).toEqual([]);
    h.down(rightEdgeScreen.x + 4, rightEdgeScreen.y);
    expect(pulls(h)).toEqual([]);
    const free = setup();
    free.hover(rightEdgeScreen.x + 4, rightEdgeScreen.y);
    expect(free.canvas.style.cursor).not.toBe('');
  });

  it('the highlight leaves out a hidden selected edge, a hidden hover edge and the hidden sides of a selected corner', () => {
    const state = sketchReducer(confirmedState(), { type: 'selectEdge', edge: 1 });
    expect(edgeHighlightCollection(state, null, null).features).toHaveLength(1);
    expect(edgeHighlightCollection(state, null, hiddenRight).features).toHaveLength(0);
    expect(edgeHighlightCollection(state, 1, hiddenRight).features).toHaveLength(0);
    expect(edgeHighlightCollection(confirmedState(), 1, hiddenRight).features).toHaveLength(0);
    expect(edgeHighlightCollection(confirmedState(), 0, hiddenRight).features).toHaveLength(1);
    const corner = { ...(confirmedState() as object), selectedVertex: 2 } as SketchState;
    expect(edgeHighlightCollection(corner, null, hiddenRight).features.map((f) => f.properties.edge)).toEqual([2]);
  });
});
