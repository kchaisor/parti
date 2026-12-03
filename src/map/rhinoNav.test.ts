import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  NAV_HINT_LABEL,
  NAV_HINT_TITLE,
  ORBIT_BEARING_DEG_PER_PX,
  ORBIT_PITCH_DEG_PER_PX,
  ZOOM_LEVELS_PER_PX,
  attachRhinoNav,
  beginDrag,
  navAction,
  orbitBy,
  panBy,
  zoomBy,
  type NavMap,
  type NavMapHost,
} from './rhinoNav';
import { isPrimaryButton } from '../lib/sketch/keys';

describe('navAction', () => {
  it('maps buttons and modifiers', () => {
    expect(navAction({ button: 2 })).toBe('orbit');
    expect(navAction({ button: 2, shiftKey: true })).toBe('pan');
    expect(navAction({ button: 2, ctrlKey: true })).toBe('zoom');
    expect(navAction({ button: 2, shiftKey: true, ctrlKey: true })).toBe('zoom');
    expect(navAction({ button: 2, altKey: true })).toBe('orbit');
    expect(navAction({ button: 2, metaKey: true })).toBe('orbit');
    expect(navAction({ button: 0 })).toBeNull();
    expect(navAction({ button: 0, shiftKey: true })).toBeNull();
    expect(navAction({ button: 1 })).toBeNull();
    expect(navAction({})).toBeNull();
  });
});

describe('constants and copy', () => {
  it('exist with sane values', () => {
    for (const v of [ORBIT_BEARING_DEG_PER_PX, ORBIT_PITCH_DEG_PER_PX]) expect(v).toBeGreaterThanOrEqual(0.3);
    for (const v of [ORBIT_BEARING_DEG_PER_PX, ORBIT_PITCH_DEG_PER_PX]) expect(v).toBeLessThanOrEqual(0.5);
    expect(200 * ZOOM_LEVELS_PER_PX).toBeGreaterThanOrEqual(1);
    expect(200 * ZOOM_LEVELS_PER_PX).toBeLessThanOrEqual(3);
  });

  it('pins the hint copy and wires it into the footer', () => {
    expect(NAV_HINT_LABEL).toBe('Navigation: Rhino');
    expect(NAV_HINT_TITLE).toBe('Right-drag orbit · Shift-pan · Ctrl-zoom · scroll zooms at the cursor.');
    const app = readFileSync(join(__dirname, '..', 'App.tsx'), 'utf8');
    expect(app).toContain('data-testid="nav-hint"');
    expect(app).toContain('title={NAV_HINT_TITLE}');
  });
});

const W = 800;
const H = 600;
const SCALE = 1000;

function fakeMap(init: { lng: number; lat: number; zoom: number; bearing: number; pitch: number }) {
  const cam = { ...init };
  const rad = () => (cam.bearing * Math.PI) / 180;
  const k = () => SCALE * 2 ** (cam.zoom - 15);
  const map: NavMap & { cam: typeof cam } = {
    cam,
    getCenter: () => ({ lng: cam.lng, lat: cam.lat }),
    getZoom: () => cam.zoom,
    getBearing: () => cam.bearing,
    getPitch: () => cam.pitch,
    getMinZoom: () => 2,
    getMaxZoom: () => 20,
    getMinPitch: () => 0,
    getMaxPitch: () => 70,
    project: (p) => {
      const dx = (p.lng - cam.lng) * k();
      const dy = -(p.lat - cam.lat) * k();
      const c = Math.cos(rad());
      const s = Math.sin(rad());
      return { x: W / 2 + dx * c + dy * s, y: H / 2 + (-dx * s + dy * c) };
    },
    unproject: (q) => {
      const x = q[0] - W / 2;
      const y = q[1] - H / 2;
      const c = Math.cos(rad());
      const s = Math.sin(rad());
      return { lng: cam.lng + (x * c - y * s) / k(), lat: cam.lat - (x * s + y * c) / k() };
    },
    jumpTo: (o) => {
      if (o.center) {
        cam.lng = o.center.lng;
        cam.lat = o.center.lat;
      }
      if (o.zoom !== undefined) cam.zoom = o.zoom;
      if (o.bearing !== undefined) cam.bearing = o.bearing;
      if (o.pitch !== undefined) cam.pitch = o.pitch;
    },
  };
  return map;
}

const base = { lng: 144.97, lat: -37.8, zoom: 15, bearing: 10, pitch: 30 };

describe('camera helpers', () => {
  it('orbit keeps the pivot on screen, turns with dx, and tilts up (MapLibre direction)', () => {
    const map = fakeMap(base);
    const px = { x: 500, y: 200 };
    const start = beginDrag(map, px);
    orbitBy(map, start, 50, 20);
    expect(map.cam.bearing).toBeCloseTo(10 + 50 * ORBIT_BEARING_DEG_PER_PX);
    expect(map.cam.pitch).toBeCloseTo(30 - 20 * ORBIT_PITCH_DEG_PER_PX);
    const after = map.project(start.pivot);
    expect(after.x).toBeCloseTo(px.x, 6);
    expect(after.y).toBeCloseTo(px.y, 6);
    expect(map.cam.zoom).toBe(15);
  });

  it('orbit clamps pitch', () => {
    const map = fakeMap(base);
    const start = beginDrag(map, { x: 400, y: 300 });
    orbitBy(map, start, 0, -10000);
    expect(map.cam.pitch).toBe(70);
    orbitBy(map, start, 0, 10000);
    expect(map.cam.pitch).toBe(0);
  });

  it('pan moves the centre only', () => {
    const map = fakeMap(base);
    const before = map.getCenter();
    panBy(map, 40, -30);
    expect(map.cam.lng).not.toBe(before.lng);
    expect(map.cam.lat).not.toBe(before.lat);
    expect(map.cam.zoom).toBe(15);
    expect(map.cam.bearing).toBe(10);
    expect(map.cam.pitch).toBe(30);
  });

  it('zoom: up zooms in, down zooms out, clamped, pivot held, bearing and pitch untouched', () => {
    const map = fakeMap(base);
    const px = { x: 600, y: 250 };
    const start = beginDrag(map, px);
    zoomBy(map, start, -200);
    expect(map.cam.zoom).toBeCloseTo(15 + 200 * ZOOM_LEVELS_PER_PX);
    const after = map.project(start.pivot);
    expect(after.x).toBeCloseTo(px.x, 6);
    expect(after.y).toBeCloseTo(px.y, 6);
    expect(map.cam.bearing).toBe(10);
    expect(map.cam.pitch).toBe(30);
    zoomBy(map, start, 200);
    expect(map.cam.zoom).toBeLessThan(15);
    zoomBy(map, start, -1e6);
    expect(map.cam.zoom).toBe(20);
    zoomBy(map, start, 1e6);
    expect(map.cam.zoom).toBe(2);
  });

  it('falls back to the centre when the point cannot be unprojected', () => {
    const map = fakeMap(base);
    map.unproject = () => ({ lng: NaN, lat: NaN });
    const start = beginDrag(map, { x: 1, y: 1 });
    expect(start.pivot).toEqual({ lng: base.lng, lat: base.lat });
  });
});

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
  fire(t: string, e: Record<string, unknown>) {
    let prevented = false;
    const ev = { ...e, preventDefault: () => (prevented = true) } as unknown as Event;
    this.listeners.get(t)?.forEach((f) => f(ev));
    return prevented;
  }
}

function host() {
  const canvas = new FakeTarget() as FakeTarget & { getBoundingClientRect: () => { left: number; top: number } };
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0 });
  const map = fakeMap(base) as unknown as NavMapHost & { cam: typeof base };
  let rotateDisabled = 0;
  map.dragRotate = { disable: () => rotateDisabled++ };
  map.getCanvasContainer = () => canvas as unknown as HTMLElement;
  return { map, canvas, win: new FakeTarget(), rotateDisabled: () => rotateDisabled };
}

describe('attachRhinoNav', () => {
  it('is idempotent, disables dragRotate, and detaches every listener', () => {
    const h = host();
    const d1 = attachRhinoNav(h.map, h.win);
    const d2 = attachRhinoNav(h.map, h.win);
    expect(d2).toBe(d1);
    expect(h.rotateDisabled()).toBe(1);
    expect(h.canvas.listeners.get('mousedown')!.size).toBe(1);
    expect(h.canvas.listeners.get('contextmenu')!.size).toBe(1);
    d1();
    expect(h.canvas.count()).toBe(0);
    expect(h.win.count()).toBe(0);
    attachRhinoNav(h.map, h.win);
    expect(h.canvas.listeners.get('mousedown')!.size).toBe(1);
  });

  it('suppresses the context menu on the canvas container', () => {
    const h = host();
    attachRhinoNav(h.map, h.win);
    expect(h.canvas.fire('contextmenu', {})).toBe(true);
  });

  it('right-drag orbits, window mouseup ends it, left-drag is ignored', () => {
    const h = host();
    attachRhinoNav(h.map, h.win);
    expect(h.canvas.fire('mousedown', { button: 0, clientX: 100, clientY: 100 })).toBe(false);
    h.win.fire('mousemove', { clientX: 200, clientY: 100 });
    expect(h.map.cam.bearing).toBe(10);
    expect(h.canvas.fire('mousedown', { button: 2, clientX: 100, clientY: 100 })).toBe(true);
    h.win.fire('mousemove', { clientX: 200, clientY: 100 });
    expect(h.map.cam.bearing).toBeCloseTo(10 + 100 * ORBIT_BEARING_DEG_PER_PX);
    h.win.fire('mouseup', { button: 2 });
    h.win.fire('mousemove', { clientX: 400, clientY: 100 });
    expect(h.map.cam.bearing).toBeCloseTo(10 + 100 * ORBIT_BEARING_DEG_PER_PX);
  });

  it('ctrl-drag up zooms in; shift-drag pans without changing bearing or pitch', () => {
    const h = host();
    attachRhinoNav(h.map, h.win);
    h.canvas.fire('mousedown', { button: 2, ctrlKey: true, clientX: 300, clientY: 300 });
    h.win.fire('mousemove', { clientX: 300, clientY: 100 });
    expect(h.map.cam.zoom).toBeGreaterThan(15);
    h.win.fire('mouseup', { button: 2 });
    const z = h.map.cam.zoom;
    const lng = h.map.cam.lng;
    h.canvas.fire('mousedown', { button: 2, shiftKey: true, clientX: 300, clientY: 300 });
    h.win.fire('mousemove', { clientX: 340, clientY: 300 });
    expect(h.map.cam.lng).not.toBe(lng);
    expect(h.map.cam.zoom).toBe(z);
    expect(h.map.cam.bearing).toBe(10);
    expect(h.map.cam.pitch).toBe(30);
  });
});

describe('sketch ignores non-left buttons', () => {
  it('isPrimaryButton', () => {
    expect(isPrimaryButton({ button: 0 })).toBe(true);
    expect(isPrimaryButton({})).toBe(true);
    expect(isPrimaryButton(undefined)).toBe(true);
    expect(isPrimaryButton({ button: 2 })).toBe(false);
    expect(isPrimaryButton({ button: 1 })).toBe(false);
  });

  it('useSketch guards click, mousedown and mouseup with it', () => {
    const hook = readFileSync(join(__dirname, '..', 'useSketch.ts'), 'utf8');
    expect(hook.match(/isPrimaryButton\(/g)!.length).toBeGreaterThanOrEqual(3);
  });
});
