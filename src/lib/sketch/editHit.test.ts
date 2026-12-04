import { describe, expect, it } from 'vitest';
import { editCursor } from './edgeScreen';
import { hingeZonePx, hitTestEdit } from './editHit';
import { EDGE_HINGE_ZONE_PX, EDGE_HIT_RADIUS_PX, EDGE_PARALLEL_MIN_PX, VERTEX_HIT_RADIUS_PX } from './tolerances';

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

describe('end-zone shrink rule', () => {
  it('keeps 28 px end-zones when the edge is at least 2 * 28 + 16 long', () => {
    expect(hingeZonePx(2 * EDGE_HINGE_ZONE_PX + EDGE_PARALLEL_MIN_PX)).toBe(EDGE_HINGE_ZONE_PX);
    expect(hingeZonePx(500)).toBe(EDGE_HINGE_ZONE_PX);
  });

  it('shrinks both end-zones equally so the mid-zone is exactly 16 px on shorter edges', () => {
    for (const len of [71, 60, 40, 20]) {
      const z = hingeZonePx(len);
      expect(z).toBeLessThan(EDGE_HINGE_ZONE_PX);
      expect(len - 2 * z).toBeCloseTo(EDGE_PARALLEL_MIN_PX, 9);
    }
  });

  it('on a 60 px edge the zones are 22 px: hinge up to 22, parallel from 22.5 to 37.5', () => {
    const long = rect(60, 300);
    expect(hitTestEdit(long, { x: 22, y: 0 })).toMatchObject({ kind: 'hinge', vertex: 0 });
    expect(hitTestEdit(long, { x: 22.5, y: 0 })).toEqual({ kind: 'parallel', edge: 0 });
    expect(hitTestEdit(long, { x: 37.5, y: 0 })).toEqual({ kind: 'parallel', edge: 0 });
    expect(hitTestEdit(long, { x: 38, y: 0 })).toMatchObject({ kind: 'hinge', vertex: 1 });
  });

  it('with no mid-zone left (edge under 16 px) there is only vertex or hinge', () => {
    expect(hingeZonePx(10)).toBe(0);
    const thin = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 300 }, { x: 0, y: 300 }];
    for (const x of [0, 3, 5, 7, 10]) expect(hitTestEdit(thin, { x, y: 0 })?.kind).toBe('vertex');
    const tiny = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 300 }];
    expect(hitTestEdit(tiny, { x: 5, y: 8 })).toMatchObject({ kind: 'vertex' });
  });

  it('a short edge reachable only outside both corner radii is still never parallel', () => {
    const edge = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 200, y: 200 }];
    expect(hitTestEdit(edge, { x: 5, y: 0 })?.kind).not.toBe('parallel');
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
