import { describe, expect, it } from 'vitest';
import type { RingHidden } from './facing';
import { editCursor } from './edgeScreen';
import { hingeZonePx, hitTestEdit } from './editHit';
import { EDGE_HINGE_ZONE_PX, EDGE_HIT_RADIUS_PX, EDGE_PARALLEL_MIN_PX, HANDLE_HIT_MIN_PX, VERTEX_HIT_RADIUS_PX } from './tolerances';

const rect = (w: number, h: number) => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
const square = rect(200, 200);

describe('hit-zone constants', () => {
  it('are the agreed pixel sizes', () => {
    expect([VERTEX_HIT_RADIUS_PX, EDGE_HIT_RADIUS_PX, EDGE_HINGE_ZONE_PX, EDGE_PARALLEL_MIN_PX]).toEqual([12, 12, 28, 16]);
  });
});

describe('hitTestEdit priority', () => {
  it('corner wins over hinge and parallel, even on the edge', () => {
    expect(hitTestEdit(square, { x: 6, y: 0 })).toEqual({ kind: 'vertex', vertex: 0 });
    expect(hitTestEdit(square, { x: 0, y: 0 })).toEqual({ kind: 'vertex', vertex: 0 });
    expect(hitTestEdit(square, { x: VERTEX_HIT_RADIUS_PX, y: 0 })).toEqual({ kind: 'vertex', vertex: 0 });
    expect(hitTestEdit(square, { x: 194, y: 3 })).toEqual({ kind: 'vertex', vertex: 1 });
    expect(hitTestEdit(square, { x: 3, y: 197 })).toEqual({ kind: 'vertex', vertex: 3 });
  });

  it('the nearest corner wins when two are in range', () => {
    const tight = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 100 }, { x: 0, y: 100 }];
    expect(hitTestEdit(tight, { x: 14, y: 0 })).toEqual({ kind: 'vertex', vertex: 1 });
    expect(hitTestEdit(tight, { x: 6, y: 0 })).toEqual({ kind: 'vertex', vertex: 0 });
  });

  it('18 px along an edge from a corner and 4 px off it is a hinge of that end', () => {
    expect(hitTestEdit(square, { x: 18, y: 4 })).toEqual({ kind: 'hinge', edge: 0, vertex: 0, pivot: 1 });
    expect(hitTestEdit(square, { x: 182, y: -4 })).toEqual({ kind: 'hinge', edge: 0, vertex: 1, pivot: 0 });
    expect(hitTestEdit(square, { x: 196, y: 190 - 8 })).toEqual({ kind: 'hinge', edge: 1, vertex: 2, pivot: 1 });
  });

  it('the midpoint and the body past the end-zone are parallel', () => {
    expect(hitTestEdit(square, { x: 100, y: 0 })).toEqual({ kind: 'parallel', edge: 0 });
    expect(hitTestEdit(square, { x: 100, y: 5 })).toEqual({ kind: 'parallel', edge: 0 });
    expect(hitTestEdit(square, { x: 200 - 5, y: 100 })).toEqual({ kind: 'parallel', edge: 1 });
    expect(hitTestEdit(square, { x: EDGE_HINGE_ZONE_PX + 1, y: 0 })).toEqual({ kind: 'parallel', edge: 0 });
  });

  it('the end-zone ends at 28 px on a long edge', () => {
    expect(hitTestEdit(square, { x: EDGE_HINGE_ZONE_PX, y: 0 })).toMatchObject({ kind: 'hinge' });
    expect(hitTestEdit(square, { x: 200 - EDGE_HINGE_ZONE_PX, y: 0 })).toMatchObject({ kind: 'hinge' });
  });

  it('misses outside the radius and returns null for no ring', () => {
    expect(hitTestEdit(square, { x: 100, y: EDGE_HIT_RADIUS_PX + 0.5 })).toBeNull();
    expect(hitTestEdit(square, { x: 100, y: 100 })).toBeNull();
    expect(hitTestEdit(square, { x: 300, y: 0 })).toBeNull();
    expect(hitTestEdit([], { x: 0, y: 0 })).toBeNull();
    expect(hitTestEdit([{ x: 5, y: 5 }], { x: 5, y: 5 })).toBeNull();
  });
});

describe('hinge zone: min(28, 25% of the edge)', () => {
  it('is 28 px once the edge is at least 112 px, 25% of the length below that', () => {
    expect(hingeZonePx(112)).toBe(EDGE_HINGE_ZONE_PX);
    expect(hingeZonePx(500)).toBe(EDGE_HINGE_ZONE_PX);
    expect(hingeZonePx(60)).toBe(15);
    expect(hingeZonePx(40)).toBe(10);
    expect(hingeZonePx(10)).toBe(2.5);
    expect(hingeZonePx(0)).toBe(0);
  });

  it('on a 60 px edge the zones are 15 px: hinge up to 15, parallel from 15.5 to 44.5', () => {
    const long = rect(60, 300);
    expect(hitTestEdit(long, { x: 15, y: 0 })).toMatchObject({ kind: 'hinge', vertex: 0 });
    expect(hitTestEdit(long, { x: 15.5, y: 0 })).toEqual({ kind: 'parallel', edge: 0 });
    expect(hitTestEdit(long, { x: 44.5, y: 0 })).toEqual({ kind: 'parallel', edge: 0 });
    expect(hitTestEdit(long, { x: 45, y: 0 })).toMatchObject({ kind: 'hinge', vertex: 1 });
  });

  it('a mid-body parallel hit exists on every edge long enough to leave the corner discs', () => {
    for (const len of [30, 60, 112, 300]) {
      const r = rect(len, 300);
      expect(hitTestEdit(r, { x: len / 2, y: 6 })).toEqual({ kind: 'parallel', edge: 0 });
    }
  });

  it('with no body (edge under 16 px) there is only vertex or hinge', () => {
    const thin = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 300 }, { x: 0, y: 300 }];
    for (const x of [0, 3, 5, 7, 10]) expect(hitTestEdit(thin, { x, y: 0 })?.kind).toBe('vertex');
    const tiny = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 300 }];
    expect(hitTestEdit(tiny, { x: 5, y: 8 })).toMatchObject({ kind: 'vertex' });
  });

  it('a short edge reachable only outside both corner radii is still never parallel', () => {
    const edge = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 200, y: 200 }];
    expect(hitTestEdit(edge, { x: 5, y: 0 })?.kind).not.toBe('parallel');
  });

  it('corner priority is unchanged by the new formula', () => {
    const r = rect(60, 300);
    expect(hitTestEdit(r, { x: 10, y: 0 })).toEqual({ kind: 'vertex', vertex: 0 });
    expect(hitTestEdit(r, { x: 50, y: 5 })).toEqual({ kind: 'vertex', vertex: 1 });
  });
});

describe('hit size', () => {
  it('every handle hit is at least 24 px across', () => {
    expect(HANDLE_HIT_MIN_PX).toBe(24);
    expect(VERTEX_HIT_RADIUS_PX * 2).toBeGreaterThanOrEqual(HANDLE_HIT_MIN_PX);
    expect(EDGE_HIT_RADIUS_PX * 2).toBeGreaterThanOrEqual(HANDLE_HIT_MIN_PX);
    expect(VERTEX_HIT_RADIUS_PX).toBeGreaterThanOrEqual(12);
  });

  it('the mid-handle hit stays 24 px along a short edge', () => {
    const r = rect(44, 300);
    expect(hitTestEdit(r, { x: 11, y: 10 })).toEqual({ kind: 'parallel', edge: 0 });
    expect(hitTestEdit(r, { x: 33, y: 10 })).toEqual({ kind: 'parallel', edge: 0 });
  });

  it('the corner hit is a 24 px-wide target', () => {
    expect(hitTestEdit(square, { x: 12, y: 0 })).toEqual({ kind: 'vertex', vertex: 0 });
    expect(hitTestEdit(square, { x: -8, y: -8 })).toEqual({ kind: 'vertex', vertex: 0 });
  });
});

describe('hover cursors', () => {
  it('vertex is move, hinge is crosshair, parallel is the resize cursor from the screen normal', () => {
    expect(editCursor(square, { kind: 'vertex', vertex: 0 })).toBe('move');
    expect(editCursor(square, { kind: 'hinge', edge: 0, vertex: 0, pivot: 1 })).toBe('crosshair');
    expect(editCursor(square, { kind: 'parallel', edge: 1 })).toBe('ew-resize');
    expect(editCursor(square, { kind: 'parallel', edge: 0 })).toBe('ns-resize');
  });
});

describe('hitTestEdit with hidden parts', () => {
  const hidden: RingHidden = { edges: [false, true, true, true], vertices: [false, false, true, true] };

  it('a hidden corner cannot be hit and the visible edge underneath takes the hit instead', () => {
    expect(hitTestEdit(square, { x: 197, y: 200 }, null)).toEqual({ kind: 'vertex', vertex: 2 });
    expect(hitTestEdit(square, { x: 197, y: 200 }, hidden)).toBeNull();
    expect(hitTestEdit(square, { x: 3, y: 197 }, hidden)).toBeNull();
    expect(hitTestEdit(square, { x: 3, y: 3 }, hidden)).toEqual({ kind: 'vertex', vertex: 0 });
  });

  it('a hidden edge takes no hit and does not highlight, but the visible edge still does', () => {
    expect(hitTestEdit(square, { x: 100, y: 200 }, null)).toEqual({ kind: 'parallel', edge: 2 });
    expect(hitTestEdit(square, { x: 100, y: 200 }, hidden)).toBeNull();
    expect(hitTestEdit(square, { x: 200, y: 100 }, hidden)).toBeNull();
    expect(hitTestEdit(square, { x: 100, y: 0 }, hidden)).toEqual({ kind: 'parallel', edge: 0 });
  });

  it('no hidden set hits everything as before', () => {
    expect(hitTestEdit(square, { x: 100, y: 200 })).toEqual(hitTestEdit(square, { x: 100, y: 200 }, null));
  });
});
