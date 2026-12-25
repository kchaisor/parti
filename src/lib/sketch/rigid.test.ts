import { describe, expect, it } from 'vitest';
import type { Metres } from './projection';
import { RIGID_FREEHAND, rigidRing, rigidShape } from './rigid';
import { jitter, rng, rotate } from './testShapes';
import { viewCamera } from './viewCamera';

const shapes: Record<string, Metres[]> = {
  box: [[-12, -8], [12, -8], [12, 8], [-12, 8]],
  L: [[-12, -12], [12, -12], [12, -3], [-3, -3], [-3, 12], [-12, 12]],
  U: [[-14, -10], [14, -10], [14, 10], [6, 10], [6, -2], [-6, -2], [-6, 10], [-14, 10]],
};
const round = (n: number, rx: number, ry: number): Metres[] => Array.from({ length: n }, (_, i) => [rx * Math.cos((i * 2 * Math.PI) / n), ry * Math.sin((i * 2 * Math.PI) / n)]);

const cornerCosines = (ring: Metres[]) =>
  ring.map((p, i) => {
    const [a, b] = [ring[(i + ring.length - 1) % ring.length], ring[(i + 1) % ring.length]];
    const [u, v] = [[a[0] - p[0], a[1] - p[1]], [b[0] - p[0], b[1] - p[1]]];
    return Math.abs(u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v));
  });

describe('rigidShape', () => {
  it.each(Object.entries(shapes))('makes a rough %s square at every corner, at any angle', (_name, corners) => {
    for (let seed = 1; seed <= 24; seed++) {
      const shape = rigidShape(rotate(jitter(corners, rng(seed), 1), seed * 15), RIGID_FREEHAND);
      const ring = shape && rigidRing(shape);
      expect(ring).toHaveLength(corners.length);
      expect(Math.max(...cornerCosines(ring!))).toBeLessThan(1e-6);
      for (const want of rotate(corners, seed * 15)) expect(Math.min(...ring!.map((p) => Math.hypot(p[0] - want[0], p[1] - want[1])))).toBeLessThan(2.5);
    }
  });

  it('drops a small extra wall at a corner', () => {
    expect(rigidShape([[-12, -8], [10, -8], [12, -6], [12, 8], [-12, 8]], RIGID_FREEHAND)?.offsets).toHaveLength(4);
  });

  it('squares a wall that leans by about 10 degrees', () => {
    expect(rigidShape([[-12, -8], [12, -8], [9, 8], [-12, 8]], RIGID_FREEHAND)?.offsets).toHaveLength(4);
  });

  it('leaves clearly angled and curved shapes alone', () => {
    expect(rigidShape([[-14, -8], [12, -8], [3, 8], [-14, 8]], RIGID_FREEHAND)).toBeNull();
    expect(rigidShape([[-10, -8], [10, -8], [0, 9]], RIGID_FREEHAND)).toBeNull();
    expect(rigidShape(round(24, 10, 10), RIGID_FREEHAND)).toBeNull();
    expect(rigidShape(round(24, 14, 9), RIGID_FREEHAND)).toBeNull();
  });

  it('squares an L whose walls are only crooked on the ground because of the tilt', () => {
    const cam = viewCamera([[-20, 30], [20, 30], [20, -30], [-20, -30]], [[551, 279], [898, 279], [1078, 616], [528, 616]].map(([x, y]) => ({ x, y })), { width: 1180, height: 820 }, 36.87)!;
    const drawn = [[747, 363], [734, 487], [649, 480], [648, 327], [742, 313], [852, 312], [843, 387]];
    const ground = drawn.map(([x, y]) => cam.atHeight({ x, y }, 0)!);
    const seen = (p: Metres): Metres => {
      const { x, y } = cam.project([...p, 0]);
      return [x, y];
    };
    expect(rigidShape(ground, RIGID_FREEHAND, seen)?.offsets).toHaveLength(6);
  });
});
