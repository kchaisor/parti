import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { polygonAreaM2 } from './measure';
import { localProjector, type Metres } from './projection';
import { rationalise, ringSelfIntersects } from './rationalise';
import { at, ORIGIN, ringAt } from './testGeo';
import { jitter, rng, rotate } from './testShapes';
import * as T from './tolerances';

const { project } = localProjector(ORIGIN);
const metres = (ring: ReturnType<typeof ringAt>) => ring.map(project);

const interior = (a: Metres, b: Metres, c: Metres) => {
  const u = [a[0] - b[0], a[1] - b[1]];
  const v = [c[0] - b[0], c[1] - b[1]];
  return (Math.acos((u[0] * v[0] + u[1] * v[1]) / (Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1]))) * 180) / Math.PI;
};

const RECT: Metres[] = [[0, 0], [20, 0], [20, 12], [0, 12]];
const L_SHAPE: Metres[] = [[0, 0], [20, 0], [20, 8], [8, 8], [8, 20], [0, 20]];
const T_SHAPE: Metres[] = [[0, 0], [24, 0], [24, 8], [16, 8], [16, 24], [8, 24], [8, 8], [0, 8]];
const TRIANGLE: Metres[] = [[0, 0], [24, 3], [9, 17]];

describe('rationalise', () => {
  it('snaps a slightly crooked rectangle to an exact one', () => {
    const noisy: Metres[] = [[0.3, -0.2], [19.6, 0.4], [20.3, 11.7], [-0.2, 12.4]];
    const r = rationalise(ringAt(noisy));
    expect(r).toMatchObject({ kind: 'rectangle', changed: true });
    const m = metres(r.ring);
    expect(m).toHaveLength(4);
    for (let i = 0; i < 4; i++) expect(interior(m[(i + 3) % 4], m[i], m[(i + 1) % 4])).toBeCloseTo(90, 6);
    const len = m.map((p, i) => Math.hypot(m[(i + 1) % 4][0] - p[0], m[(i + 1) % 4][1] - p[1]));
    expect(len[0]).toBeCloseTo(len[2], 6);
    expect(len[1]).toBeCloseTo(len[3], 6);
  });

  it('uses the mean of opposite edge lengths and stays centred on the centroid', () => {
    const r = rationalise(ringAt([[0, 0], [20, 0], [20.6, 12], [-0.4, 12]]));
    expect(r.kind).toBe('rectangle');
    const m = metres(r.ring);
    const w = Math.hypot(m[1][0] - m[0][0], m[1][1] - m[0][1]);
    expect(w).toBeCloseTo(20.5, 1);
    const cx = m.reduce((s, p) => s + p[0], 0) / 4;
    const cy = m.reduce((s, p) => s + p[1], 0) / 4;
    expect(cx).toBeCloseTo(10.05, 0);
    expect(cy).toBeCloseTo(6, 0);
  });

  it('snaps a rotated rectangle without turning it', () => {
    const rotated = rotate(RECT, 33, [10, 6]);
    const r = rationalise(ringAt(jitter(rotated, rng(5), 0.2)));
    expect(r.kind).toBe('rectangle');
    const m = metres(r.ring);
    expect((Math.atan2(m[1][1] - m[0][1], m[1][0] - m[0][0]) * 180) / Math.PI).toBeCloseTo(33, 0);
  });

  it('works for clockwise and counter-clockwise rings alike and keeps the winding', () => {
    const ccw = ringAt(jitter(RECT, rng(2), 0.2));
    const cw = [...ccw].reverse();
    for (const ring of [ccw, cw]) {
      const r = rationalise(ring);
      expect(r.kind).toBe('rectangle');
      const signed = (pts: Metres[]) => pts.reduce((s, p, i) => s + (p[0] * pts[(i + 1) % pts.length][1] - pts[(i + 1) % pts.length][0] * p[1]), 0);
      expect(Math.sign(signed(metres(r.ring)))).toBe(Math.sign(signed(metres(ring))));
    }
  });

  it('keeps an L at six vertices and squares its corners', () => {
    const r = rationalise(ringAt(jitter(L_SHAPE, rng(11), 0.25)));
    expect(r.kind).toBe('squared');
    expect(r.ring).toHaveLength(6);
    const m = metres(r.ring);
    for (let i = 0; i < 6; i++) expect(Math.abs(interior(m[(i + 5) % 6], m[i], m[(i + 1) % 6]) - 90)).toBeLessThan(1e-6);
  });

  it('keeps a T at eight vertices', () => {
    const r = rationalise(ringAt(jitter(T_SHAPE, rng(12), 0.25)));
    expect(r.ring).toHaveLength(8);
    expect(r.kind).toBe('squared');
  });

  it('leaves a triangle with no near-right angle and no parallel edges alone', () => {
    const ring = ringAt(TRIANGLE);
    const r = rationalise(ring);
    expect(r).toEqual({ ring, kind: 'none', changed: false });
    expect(r.ring).toBe(ring);
  });

  it('leaves a shape alone where corners are not near right', () => {
    const ring = ringAt(Array.from({ length: 5 }, (_, i): Metres => [Math.cos((i * 2 * Math.PI) / 5) * 10, Math.sin((i * 2 * Math.PI) / 5) * 10]));
    expect(rationalise(ring).changed).toBe(false);
  });

  it('straightens near-parallel edges of a non-rectangular outline', () => {
    const trapezoid: Metres[] = [[0, 0], [30, 1.5], [26, 15], [4, 13.5]];
    const r = rationalise(ringAt(trapezoid));
    expect(r.changed).toBe(true);
    const m = metres(r.ring);
    const ang = (i: number) => Math.atan2(m[(i + 1) % 4][1] - m[i][1], m[(i + 1) % 4][0] - m[i][0]);
    expect(Math.abs(Math.sin(ang(0) - ang(2)))).toBeLessThan(1e-9);
  });

  it('rejects a snap that would move a vertex too far or change the area too much', () => {
    const r = rationalise(ringAt([[0, 0], [60, 0], [60 + 10, 40], [0, 40]]));
    expect(r.changed).toBe(false);
  });

  it('rejects any result that would self-intersect', () => {
    const bowtie = ringAt([[0, 0], [20, 12], [20, 0], [0, 12]]);
    const r = rationalise(bowtie);
    expect(r).toEqual({ ring: bowtie, kind: 'none', changed: false });
  });

  it('is idempotent', () => {
    for (const shape of [RECT, L_SHAPE, T_SHAPE]) {
      const first = rationalise(ringAt(jitter(shape, rng(3), 0.3)));
      expect(first.changed).toBe(true);
      const again = rationalise(first.ring);
      expect(again.changed).toBe(false);
      expect(again.ring).toBe(first.ring);
    }
  });

  it('survives degenerate input', () => {
    expect(rationalise([]).changed).toBe(false);
    expect(rationalise([at(0, 0), at(1, 1)]).changed).toBe(false);
    expect(rationalise(ringAt([[0, 0], [5, 0], [10, 0]])).changed).toBe(false);
    expect(rationalise(ringAt([[0, 0], [0, 0], [10, 0], [10, 10]])).changed).toBe(false);
    expect(rationalise(ringAt([[0, 0], [10, 0], [20, 0.1], [20, 10], [0, 10]])).ring.length).toBeGreaterThanOrEqual(4);
  });

  it('handles a very small outline (about 1.5 m) and a very large one (about 2 km)', () => {
    const small = rationalise(ringAt([[0, 0], [1.5, 0.02], [1.5, 1.01], [0, 1]]));
    expect(small.kind).toBe('rectangle');
    const large = rationalise(ringAt([[0, 0], [2000, 30], [1990, 1500], [-10, 1480]]));
    expect(['rectangle', 'squared', 'none']).toContain(large.kind);
    expect(large.changed).toBe(false);
  });

  it('stops short of a slivered-away corner (collinear vertices stay put)', () => {
    const r = rationalise(ringAt([[0, 0], [10, 0], [20, 0], [20, 12], [0, 12]]));
    expect(r.ring).toHaveLength(5);
  });
});

describe('rationalise property tests (seeded)', () => {
  const shapes: [string, Metres[]][] = [['rectangle', RECT], ['L', L_SHAPE], ['T', T_SHAPE], ['triangle', TRIANGLE]];

  it.each(shapes)('%s: never self-intersects, idempotent, area within tolerance, vertices within shift', (_name, shape) => {
    const rand = rng(20261203);
    let changedCount = 0;
    for (let i = 0; i < 300; i++) {
      const scale = 0.4 + rand() * 4;
      const noise = rand() * 0.9;
      const rotated = rotate(shape.map(([x, y]) => [x * scale, y * scale] as Metres), rand() * 360);
      const flipped = rand() < 0.5 ? [...rotated].reverse() : rotated;
      const ring = ringAt(jitter(flipped, rand, noise));
      const r = rationalise(ring);
      const rm = metres(r.ring);
      expect(ringSelfIntersects(rm)).toBe(ringSelfIntersects(metres(ring)));
      if (r.changed) {
        changedCount++;
        expect(Math.abs(polygonAreaM2(r.ring) - polygonAreaM2(ring))).toBeLessThanOrEqual(T.MAX_AREA_CHANGE_FRACTION * polygonAreaM2(ring) + 1e-6);
        const orig = metres(ring);
        rm.forEach((p, k) => expect(Math.hypot(p[0] - orig[k][0], p[1] - orig[k][1])).toBeLessThanOrEqual(T.MAX_VERTEX_SHIFT_M + 1e-6));
        expect(ringSelfIntersects(rm)).toBe(false);
        expect(r.kind).not.toBe('none');
        const again = rationalise(r.ring);
        expect(again.changed).toBe(false);
        expect(again.ring).toBe(r.ring);
      } else {
        expect(r.ring).toBe(ring);
        expect(r.kind).toBe('none');
      }
    }
    if (_name !== 'triangle') expect(changedCount).toBeGreaterThan(20);
  });
});

describe('tolerances live in one file', () => {
  const src = readFileSync(join(__dirname, 'rationalise.ts'), 'utf8');

  it('rationalise.ts imports every tolerance from ./tolerances', () => {
    expect(src).toMatch(/from '\.\/tolerances'/);
    for (const name of ['RIGHT_ANGLE_TOLERANCE_DEG', 'PARALLEL_TOLERANCE_DEG', 'MAX_VERTEX_SHIFT_M', 'MAX_AREA_CHANGE_FRACTION', 'RECTANGLE_OPPOSITE_LENGTH_RATIO_MIN']) {
      expect(src).toContain(name);
      expect(src).not.toMatch(new RegExp(`const ${name}\\b`));
    }
  });

  it('has no tolerance-like numeric literals outside the tolerances file (only 0, 1, 2, 3, 4, 6, 180 as arithmetic)', () => {
    const literals = [...src.replace(/\/\/.*$/gm, '').matchAll(/(?<![\w.])\d+(\.\d+)?(e-?\d+)?(?![\w.])/g)].map((m) => m[0]);
    expect(literals.filter((l) => !['0', '1', '2', '3', '4', '6', '180'].includes(l))).toEqual([]);
  });

  it('simplify.ts still exports its tolerances from the shared file', async () => {
    const s = await import('./simplify');
    expect(s.SIMPLIFY_TOLERANCE_M).toBe(T.SIMPLIFY_TOLERANCE_M);
    expect(s.MIN_OUTLINE_AREA_M2).toBe(T.MIN_OUTLINE_AREA_M2);
    expect(readFileSync(join(__dirname, 'simplify.ts'), 'utf8')).not.toMatch(/const (SIMPLIFY_TOLERANCE_M|MIN_OUTLINE_AREA_M2|DUPLICATE_POINT_M)\s*=/);
  });

  it('every tolerance has its unit or kind in the name', () => {
    for (const name of Object.keys(T)) expect(name).toMatch(/_(M|M2|DEG|FRACTION|MIN|PASSES|SIN|PX)$/);
  });
});
