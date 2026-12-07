import { describe, expect, it } from 'vitest';
import { BOX_MIN_PITCH_DEG } from '../lib/sketch/tolerances';
import { boxView, emptyPen, groundAt, isTilted, penSample, pointerPoints, sketchTouchAction, tipDown, jumpBreaks, penDebugLine } from './boxPen';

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

describe('emptyPen', () => {
  it('starts with no strokes and no phase', () => {
    expect(emptyPen()).toEqual({ ground: [], upright: [], phase: null });
  });
});

describe('pointerPoints', () => {
  const rect = { left: 10, top: 20 };

  it('uses every coalesced sample a pen reports, in canvas pixels with their fractions', () => {
    const e = { clientX: 60.5, clientY: 80.25, getCoalescedEvents: () => [{ clientX: 50.25, clientY: 70.5 }, { clientX: 60.5, clientY: 80.25 }] };
    expect(pointerPoints(e, rect)).toEqual([{ x: 40.25, y: 50.5 }, { x: 50.5, y: 60.25 }]);
  });

  it('falls back to the event itself when the browser gives no coalesced samples', () => {
    expect(pointerPoints({ clientX: 60.5, clientY: 80.25 }, rect)).toEqual([{ x: 50.5, y: 60.25 }]);
    expect(pointerPoints({ clientX: 60.5, clientY: 80.25, getCoalescedEvents: () => [] }, rect)).toEqual([{ x: 50.5, y: 60.25 }]);
  });
});

describe('tipDown', () => {
  it('a pen hovering after lift-off (no button held) is not drawing; pressed or unknown is', () => {
    expect(tipDown({ buttons: 0 })).toBe(false);
    expect(tipDown({ buttons: 2 })).toBe(false);
    expect(tipDown({ buttons: 1 })).toBe(true);
    expect(tipDown({ buttons: 3 })).toBe(true);
    expect(tipDown({})).toBe(true);
  });

  it('a pen with no pressure has left the tablet, even if the browser still reports the tip button', () => {
    expect(tipDown({ buttons: 1, pointerType: 'pen', pressure: 0 })).toBe(false);
    expect(tipDown({ buttons: 1, pointerType: 'pen', pressure: 0.4 })).toBe(true);
    expect(tipDown({ buttons: 1, pointerType: 'mouse', pressure: 0 })).toBe(true);
  });

  it('pointerPoints drops hover samples, so a stroke never jumps to where the pen hovers next', () => {
    const e = { clientX: 900, clientY: 900, buttons: 1, getCoalescedEvents: () => [{ clientX: 60, clientY: 80, buttons: 1 }, { clientX: 900, clientY: 900, buttons: 1, pointerType: 'pen', pressure: 0 }] };
    expect(pointerPoints(e, { left: 0, top: 0 })).toEqual([{ x: 60, y: 80 }]);
  });
});

describe('sketchTouchAction', () => {
  it('stops the browser panning on a pen or touch drag while a drag draws, and hands control back after', () => {
    expect(sketchTouchAction(true)).toBe('none');
    expect(sketchTouchAction(false)).toBe('');
  });
});

describe('jumpBreaks', () => {
  it('a pen that comes back to the tablet somewhere else starts over instead of drawing a line across', () => {
    expect(jumpBreaks({ x: 100, y: 100 }, { x: 600, y: 700 })).toBe(true);
    expect(jumpBreaks({ x: 100, y: 100 }, { x: 130, y: 140 })).toBe(false);
    expect(jumpBreaks(null, { x: 600, y: 700 })).toBe(false);
  });
});

describe('penDebugLine', () => {
  it('names the event, the device and the contact signals a lift-off depends on', () => {
    expect(penDebugLine({ type: 'pointerup', pointerType: 'pen', pointerId: 2, buttons: 0, pressure: 0 })).toBe('pointerup · pen · id 2 · buttons 0 · pressure 0.00');
    expect(penDebugLine({ type: 'mouseup' })).toBe('mouseup · mouse · id - · buttons - · pressure -');
  });
});
