import { describe, expect, it } from 'vitest';
import { insideRing, signedAreaM } from './clip';
import { localProjector, type Metres } from './projection';
import { climbDeg, roofRuleAt, roofShape, ROOF_FORMS, USUAL_PITCH_DEG, withRoof, type RoofForm, type RoofRule, type RoofShape } from './roofs';
import { ORIGIN, ringAt } from './testGeo';

const { project } = localProjector(ORIGIN);
const turn = (deg: number) => ([x, y]: Metres): Metres => {
  const a = (deg * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
};
const rect: Metres[] = [[0, 0], [40, 0], [40, 16], [0, 16]];
const L: Metres[] = [[0, 0], [40, 0], [40, 12], [14, 12], [14, 36], [0, 36]];
const U: Metres[] = [[0, 0], [50, 0], [50, 40], [36, 40], [36, 14], [12, 14], [12, 40], [0, 40]];
const kite: Metres[] = [[0, 0], [30, -6], [38, 14], [10, 22]];
const curve: Metres[] = Array.from({ length: 16 }, (_, i) => [15 * Math.cos((i * Math.PI) / 8), 9 * Math.sin((i * Math.PI) / 8)]);
const boomerang: Metres[] = [[0, 0], [30, 10], [60, 0], [58, 14], [30, 25], [2, 14]];
const rule = (form: RoofForm, more: Partial<RoofRule> = {}): RoofRule => ({ form, pitchDeg: USUAL_PITCH_DEG[form], ...more });
const tan = (deg: number) => Math.tan((deg * Math.PI) / 180);

/** Height over a spot, found from whichever faces cover it. */
function heightsAt(shape: RoofShape, p: Metres): number[] {
  return shape.faces.flatMap((f) => {
    const ring = f.map((c) => project(c.at));
    if (!insideRing(p, ring)) return [];
    // From the corner and the two that make the widest triangle with it.
    const pick = ring.flatMap((_, i) => ring.map((_q, j) => [i, j])).reduce((best, [i, j]) => (Math.abs(signedAreaM([ring[0], ring[i], ring[j]])) > Math.abs(signedAreaM([ring[0], ring[best[0]], ring[best[1]]])) ? [i, j] : best), [1, 2]);
    const [a, b, c] = [0, ...pick];
    const area = signedAreaM([ring[a], ring[b], ring[c]]);
    const [wa, wb] = [signedAreaM([p, ring[b], ring[c]]) / area, signedAreaM([ring[a], p, ring[c]]) / area];
    return [wa * f[a].up + wb * f[b].up + (1 - wa - wb) * f[c].up];
  });
}

describe('roof forms', () => {
  it('covers every outline exactly once, whichever way it is turned', () => {
    for (const outline of [rect, L, U, kite, curve, boomerang])
      for (const deg of [0, 33, 200])
        for (const form of ROOF_FORMS) {
          for (const ring of [outline.map(turn(deg)), outline.map(turn(deg)).reverse()]) {
            const shape = roofShape(ringAt(ring), rule(form));
            if (form === 'flat' || (form === 'hip' && outline === boomerang)) {
              expect(shape).toBeNull();
              continue;
            }
            const covered = shape!.faces.reduce((sum, f) => sum + signedAreaM(f.map((c) => project(c.at))), 0);
            expect(covered / Math.abs(signedAreaM(ring))).toBeCloseTo(1, 3);
            expect(shape!.riseM).toBeGreaterThan(0.5);
          }
        }
  });

  it('puts a hip as high above each spot as it is far from the nearest wall', () => {
    for (const outline of [rect, L, U, kite]) {
      const shape = roofShape(ringAt(outline), rule('hip', { pitchDeg: 45 }))!;
      expect(shape.wallM).toBeCloseTo(0, 2);
      let tried = 0;
      for (let x = 0.7; x < 50; x += 2.3)
        for (let y = -5.6; y < 40; y += 2.3) {
          if (!insideRing([x, y], outline)) continue;
          const [h, ...more] = heightsAt(shape, [x, y]);
          expect(more).toEqual([]);
          tried++;
          if (outline === kite) continue;
          // Square walls: the biggest square around the spot that still fits.
          let r = 0;
          while ([-1, -0.5, 0, 0.5, 1].every((s) => ([[s, 1], [s, -1], [1, s], [-1, s]] as Metres[]).every(([i, j]) => insideRing([x + i * (r + 0.05), y + j * (r + 0.05)], outline)))) r += 0.05;
          expect(Math.abs(h - r)).toBeLessThan(0.12);
        }
      expect(tried).toBeGreaterThan(20);
    }
  });

  it('runs a ridge along each wing of an L, and turns it when asked', () => {
    const gable = roofShape(ringAt(L), rule('gable'))!;
    expect(heightsAt(gable, [30, 6.001])[0]).toBeCloseTo(6 * tan(25), 2);
    expect(heightsAt(gable, [7.001, 30])[0]).toBeCloseTo(7 * tan(25), 2);
    expect(gable.riseM).toBeCloseTo(7 * tan(25), 2);
    expect(roofShape(ringAt(rect), rule('gable'))!.riseM).toBeCloseTo(8 * tan(25), 2);
    expect(roofShape(ringAt(rect), rule('gable', { facingDeg: 90 }))!.riseM).toBeCloseTo(20 * tan(25), 2);
  });

  it('gives a skillion one plane and a high wall, and a sawtooth a row of them', () => {
    const skillion = roofShape(ringAt(rect), rule('skillion', { facingDeg: 0 }))!;
    expect(skillion.faces).toHaveLength(1);
    expect([skillion.riseM, skillion.wallM]).toEqual([expect.closeTo(16 * tan(8), 2), expect.closeTo(16 * tan(8), 2)]);
    expect(heightsAt(skillion, [20, 4])[0]).toBeCloseTo(4 * tan(8), 2);
    const saw = roofShape(ringAt(rect), rule('sawtooth'))!;
    expect(saw.faces).toHaveLength(7);
    expect(saw.riseM).toBeCloseTo((40 / 7) * tan(20), 2);
  });

  it('folds a faceted roof into planes that meet without gaps', () => {
    const shape = roofShape(ringAt(rect), rule('faceted'))!;
    expect(shape.faces.length).toBeGreaterThan(8);
    expect(shape.riseM).toBeCloseTo(8 * tan(20), 2);
    // The only upright parts are on the outline.
    for (const w of shape.walls) expect(Math.min(w[0].up, w[1].up)).toBe(0);
  });

  it('keeps its lean when the building turns or a step-back reverses the outline', () => {
    for (const form of ['skillion', 'sawtooth', 'faceted'] as const) {
      const start = climbDeg(ringAt(rect), rule(form), ringAt(rect));
      for (const deg of [1, 44, 46, 90, 181, 300]) {
        const ring = ringAt(rect.map(turn(deg)));
        const now = climbDeg([...ring].reverse(), rule(form), ring);
        expect((((start - deg - now) % 360) + 540) % 360).toBeCloseTo(180, 1);
      }
    }
  });
});

describe('which roof a block has', () => {
  it('takes the narrowest choice, and one for the whole building replaces them all', () => {
    const all = withRoof(undefined, rule('gable'));
    const one = withRoof(all, { ...rule('faceted'), block: 'L' });
    expect(['', 'L', 'LR', 'R'].map((b) => roofRuleAt(one, b).form)).toEqual(['gable', 'faceted', 'faceted', 'gable']);
    expect(roofRuleAt(withRoof(one, { ...rule('flat'), block: 'L' }), 'L').form).toBe('flat');
    expect(withRoof(one, rule('hip'))).toEqual([rule('hip')]);
    expect(withRoof(one, rule('flat'))).toEqual([]);
  });
});

