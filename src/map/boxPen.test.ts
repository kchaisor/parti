import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BOX_MIN_PITCH_DEG } from '../lib/sketch/tolerances';
import { boxView, emptyPen, groundAt, isTilted, penForRetry, penSample, subPixel } from './boxPen';

const HORIZON_Y = 100;
function fakeMap(over: Record<string, unknown> = {}) {
  return {
    unproject: ([x, y]: [number, number]) => (y < HORIZON_Y ? { lng: x / 1000 + 5, lat: -y / 1000 } : { lng: x / 1000, lat: y / 1000 }),
    project: ([lng, lat]: [number, number]) => ({ x: lng * 1000, y: lat * 1000 }),
    getCenter: () => ({ lng: 144.98, lat: -37.8 }),
    getZoom: () => 18,
    getPitch: () => 60,
    getBearing: () => 30,
    getVerticalFieldOfView: () => 36.87,
    getCanvas: () => ({ clientHeight: 800 }),
    ...over,
  };
}

describe('isTilted', () => {
  it('is true from the minimum pitch up', () => {
    expect(isTilted(BOX_MIN_PITCH_DEG)).toBe(true);
    expect(isTilted(BOX_MIN_PITCH_DEG - 0.1)).toBe(false);
    expect(isTilted(0)).toBe(false);
  });
});

describe('groundAt', () => {
  it('returns the ground point under a screen point that round-trips', () => {
    expect(groundAt(fakeMap() as never, { x: 300, y: 400 })).toEqual([0.3, 0.4]);
  });

  it('is null above the horizon, where unprojection does not land back on the same pixel', () => {
    expect(groundAt(fakeMap() as never, { x: 300, y: 50 })).toBeNull();
  });

  it('is null when the map gives back a non-finite point', () => {
    expect(groundAt(fakeMap({ unproject: () => ({ lng: NaN, lat: 0 }) }) as never, { x: 1, y: 1 })).toBeNull();
  });
});

describe('penSample', () => {
  it('keeps the screen point and its ground point', () => {
    expect(penSample(fakeMap() as never, { x: 300, y: 400 })).toEqual({ screen: { x: 300, y: 400 }, ground: [0.3, 0.4] });
  });
});

describe('boxView', () => {
  it('builds the camera from the map view, projects through the map, and carries the pitch', () => {
    const view = boxView(fakeMap() as never)!;
    expect(view.pitchDeg).toBe(60);
    expect(view.camera.altitudeM).toBeGreaterThan(100);
    expect(view.project([0.3, 0.4])).toEqual({ x: 300, y: 400 });
  });

  it('is null when the viewport has no height, so the read fails loudly instead of guessing', () => {
    expect(boxView(fakeMap({ getCanvas: () => ({ clientHeight: 0 }) }) as never)).toBeNull();
  });
});

describe('pen state for a retry', () => {
  it('keeps the ground stroke and clears the upright', () => {
    const ground = [penSample(fakeMap() as never, { x: 10, y: 200 }), penSample(fakeMap() as never, { x: 20, y: 210 })];
    expect(penForRetry(ground)).toEqual({ ground, upright: [], phase: null });
    expect(emptyPen()).toEqual({ ground: [], upright: [], phase: null });
  });

  it('useSketch remembers the ground stroke at boxRead and restores it when the state returns to the upright phase', () => {
    const src = readFileSync(join(__dirname, '..', 'useSketch.ts'), 'utf8');
    expect(src).toContain('retryGroundRef.current = pen.ground');
    expect(src).toContain('penForRetry(retryGroundRef.current)');
  });
});

describe('subPixel', () => {
  const at = { x: 300, y: 400 };

  it('adds back the fraction the floored mouse event lost, from the pointer event at the same spot', () => {
    expect(subPixel(at, { clientX: 500, clientY: 600 }, { clientX: 500.7, clientY: 600.6 })).toEqual({ x: 300.7, y: 400.6 });
  });

  it('keeps the mouse point when the last pointer event is from somewhere else or missing', () => {
    expect(subPixel(at, { clientX: 500, clientY: 600 }, { clientX: 503.2, clientY: 600.5 })).toBe(at);
    expect(subPixel(at, { clientX: 500, clientY: 600 }, { clientX: 499.6, clientY: 600.5 })).toBe(at);
    expect(subPixel(at, { clientX: 500, clientY: 600 }, null)).toBe(at);
    expect(subPixel(at, undefined, { clientX: 500.5, clientY: 600.5 })).toBe(at);
  });

  it('changes nothing when the mouse event already carries the fraction', () => {
    expect(subPixel(at, { clientX: 500.4, clientY: 600.4 }, { clientX: 500.4, clientY: 600.4 })).toEqual(at);
  });
});
