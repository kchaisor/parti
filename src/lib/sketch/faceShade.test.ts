import { describe, expect, it } from 'vitest';
import type { Position } from '../geo';
import { insideRing, signedAreaM } from './clip';
import { faceShade, type Shade, type Solid } from './faceShade';
import { localProjector, type Metres } from './projection';
import { facingOf, roofShape } from './roofs';
import { castShadow } from './shadow';
import { ORIGIN, ringAt } from './testGeo';
import { rng, rotate } from './testShapes';

const { project } = localProjector(ORIGIN);
const rect = (x0: number, y0: number, x1: number, y1: number): Metres[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const block = (ring: Metres[], heightM: number, bottomM = 0): Solid => ({ rings: [ringAt(ring)], heightM, bottomM });
const pitched = (ring: Metres[], eaveM: number, form: 'gable' | 'sawtooth' | 'skillion'): Solid => {
  const roof = roofShape(ringAt(ring), { form, pitchDeg: 30 })!;
  const high = (f: { at: Position; up: number }[]) => f.map((p) => ({ at: p.at, heightM: eaveM + p.up }));
  return { ...block(ring, eaveM), slopes: roof.faces.map(high), gables: roof.walls.map(high) };
};
const xyz = (s: Shade) => s.points.map((p): [number, number, number] => [...project(p.at), p.heightM]);
const isRoof = (s: Shade) => facingOf(xyz(s))[2] > 0.1;
const areaOf = (s: Shade) => {
  const p = xyz(s);
  const n = [0, 0, 0];
  p.forEach((a, i) => { const b = p[(i + 1) % p.length]; for (const k of [0, 1, 2]) n[k] += a[(k + 1) % 3] * b[(k + 2) % 3] - a[(k + 2) % 3] * b[(k + 1) % 3]; });
  return Math.hypot(...n) / 2;
};
const sum = (list: Shade[]) => list.reduce((n, s) => n + areaOf(s), 0);

describe('shade on the buildings', () => {
  /** A 12 m block north of a 4 m one, 5 m apart, with the sun due north at 45 degrees. */
  const [low, tall] = [block(rect(0, 0, 10, 10), 4), block(rect(0, 15, 10, 25), 12)];
  const noon = { azimuthDeg: 0, altitudeDeg: 45 };

  it('falls on the lower roof and up the wall that faces the sun', () => {
    const on = faceShade([low, tall], noon).filter((s) => s.on === 0);
    // The roof is 8 m below the top of the tall block, so the shadow is 8 m long and 5 m of it is over the gap.
    expect(sum(on.filter(isRoof))).toBeCloseTo(30, 2);
    // The whole north wall, and the south wall, which is turned from the sun. The sides are edge on, and count as turned away.
    const walls = on.filter((s) => !isRoof(s));
    const facing = (x: number, y: number) => sum(walls.filter((s) => { const n = facingOf(xyz(s)); return n[0] * x + n[1] * y > 0.9; }));
    expect(facing(0, 1)).toBeCloseTo(40, 2);
    expect(facing(0, -1)).toBeCloseTo(40, 2);
  });

  it('leaves the taller roof in the sun, and shows nothing once the sun is down', () => {
    expect(faceShade([low, tall], noon).filter((s) => s.on === 1 && isRoof(s))).toEqual([]);
    expect(faceShade([low, tall], { azimuthDeg: 0, altitudeDeg: 3 })).toEqual([]);
  });

  it('matches a brute-force check, point by point, on walls and roofs', () => {
    const rand = rng(5);
    const L: Metres[] = [[0, 0], [24, 0], [24, 8], [8, 8], [8, 22], [0, 22]];
    let [shaded, lit, wrong] = [0, 0, 0];
    for (let k = 0; k < 14; k++) {
      const turn = rand() * 360;
      const form = (['gable', 'sawtooth', 'skillion'] as const)[k % 3];
      const solids = [block(rotate(L, turn), 5 + rand() * 9), pitched(rotate(rect(27, 0, 45, 12), turn), 3 + rand() * 9, form), block(rotate(rect(8, 8, 20, 20), turn), 4 + rand() * 14)];
      const sun = { azimuthDeg: rand() * 360, altitudeDeg: 12 + rand() * 45 };
      const [az, climb] = [(sun.azimuthDeg * Math.PI) / 180, Math.tan((sun.altitudeDeg * Math.PI) / 180)];
      const toSun = [Math.sin(az), Math.cos(az)];
      const faces = solids.map((s) => (s.slopes ? s.slopes.map((f) => f.map((p): [number, number, number] => [...project(p.at), p.heightM])) : null));
      const within = (p: Metres, r: Metres[]) => r.every((a, i) => signedAreaM([a, r[(i + 1) % r.length], p]) >= -1e-9);
      const topAt = (i: number, p: Metres): number => {
        if (!insideRing(p, solids[i].rings[0].map(project))) return -1;
        const face = faces[i]?.find((f) => within(p, f.map(([x, y]) => [x, y])));
        if (!face) return solids[i].slopes ? -1 : solids[i].heightM;
        const n = facingOf(face);
        return face[0][2] - (n[0] * (p[0] - face[0][0]) + n[1] * (p[1] - face[0][1])) / n[2];
      };
      const blocked = ([x, y, z]: number[]) => Array.from({ length: 1000 }, (_, i) => 0.02 + i * 0.08).some((d) => solids.some((_, i) => topAt(i, [x + toSun[0] * d, y + toSun[1] * d]) > z + d * climb));
      const patches = faceShade(solids, sun).map((s) => ({ on: s.on, p: xyz(s), n: facingOf(xyz(s)) }));
      /** How many patches on this solid a point lies in. */
      const hits = (on: number, q: number[], n: number[]) =>
        patches.filter((s) => {
          if (s.on !== on || s.n[0] * n[0] + s.n[1] * n[1] + s.n[2] * n[2] < 0.99) return false;
          if (Math.abs(s.p.reduce((m, a) => m + (a[0] - q[0]) * n[0] + (a[1] - q[1]) * n[1] + (a[2] - q[2]) * n[2], 0) / s.p.length) > 0.01) return false;
          return s.p.every((a, i) => {
            const b = s.p[(i + 1) % s.p.length];
            const [e, f] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [q[0] - a[0], q[1] - a[1], q[2] - a[2]]];
            return (e[1] * f[2] - e[2] * f[1]) * n[0] + (e[2] * f[0] - e[0] * f[2]) * n[1] + (e[0] * f[1] - e[1] * f[0]) * n[2] >= 0;
          });
        }).length;
      const check = (on: number, q: number[], n: number[]) => {
        const out = [q[0] + n[0] * 0.03, q[1] + n[1] * 0.03, q[2] + n[2] * 0.03];
        // Inside another block, so it can't be seen.
        if (solids.some((_, i) => topAt(i, [out[0], out[1]]) > out[2])) return;
        const expected = n[0] * toSun[0] + n[1] * toSun[1] + n[2] * climb <= 0 || blocked(out);
        if (expected) shaded++;
        else lit++;
        if (hits(on, q, n) !== (expected ? 1 : 0)) wrong++;
      };
      solids.forEach((s, on) => {
        const ring = s.rings[0].map(project);
        const run = signedAreaM(ring) < 0 ? [...ring].reverse() : ring;
        run.forEach((a, i) => {
          const b = run[(i + 1) % run.length];
          const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
          for (let t = 0; t < 12; t++) {
            const f = rand();
            check(on, [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, rand() * s.heightM], [(b[1] - a[1]) / long, (a[0] - b[0]) / long, 0]);
          }
        });
        for (let t = 0; t < 60; t++) {
          const p: Metres = [(rand() - 0.5) * 100, (rand() - 0.5) * 100];
          const z = topAt(on, p);
          if (z < 0) continue;
          const face = faces[on]?.find((f) => within(p, f.map(([x, y]) => [x, y])));
          check(on, [...p, z], face ? facingOf(face) : [0, 0, 1]);
        }
      });
    }
    expect(shaded).toBeGreaterThan(300);
    expect(lit).toBeGreaterThan(300);
    // The brute-force ray steps over thin corners now and then.
    expect(wrong / (shaded + lit)).toBeLessThan(0.01);
  });
});

describe('the shade of the hills', () => {
  /** A ridge running east to west, 20 m high, 60 m north of the building. Its south side falls 1 in 1. */
  const ridge = (p: Position) => Math.max(0, 20 - Math.abs(project(p)[1] - 80));
  const house = [{ rings: [ringAt(rect(0, 0, 10, 10))], heightM: 6 }];
  const inside = (pieces: Position[][], p: Metres) => pieces.filter((r) => insideRing(p, r.map(project))).length;

  it('covers the far side of a ridge and the ground past it, once, and joins the shadow of the building', () => {
    // The ray over the 20 m top lands 20 / tan(20) = 54.9 m south of it, at y = 25.
    const pieces = castShadow(house, { azimuthDeg: 0, altitudeDeg: 20 }, ridge, true)!.pieces;
    for (const y of [27, 40, 70]) expect(inside(pieces, [33, y])).toBe(1);
    for (const y of [22, 82, 120]) expect(inside(pieces, [33, y])).toBe(0);
    expect(inside(pieces, [5, -3])).toBe(1);
    expect(castShadow(house, { azimuthDeg: 0, altitudeDeg: 20 }, ridge)!.pieces.length).toBeLessThan(pieces.length);
  });

  it('is nowhere when the sun stands higher than every slope', () => {
    const gentle = (p: Position) => project(p)[1] * 0.1;
    expect(castShadow(house, { azimuthDeg: 0, altitudeDeg: 20 }, gentle, true)!.pieces).toEqual(castShadow(house, { azimuthDeg: 0, altitudeDeg: 20 }, gentle)!.pieces);
  });
});
