import { describe, expect, it } from 'vitest';
import { outlineFromStroke, type Px } from './strokeOutline';
import { rng } from './testShapes';

const px = (pts: [number, number][]): Px[] => pts.map(([x, y]) => ({ x, y }));

/** Walks the shape as a hand would: rounded corners, a slow wobble, and ends that miss each other. */
function drawn(corners: Px[], { seed = 1, start = 0.5, extra = 0, round = 8 } = {}): Px[] {
  const rand = rng(seed);
  const path = corners.flatMap((a, i) => {
    const b = corners[(i + 1) % corners.length];
    const steps = Math.max(2, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / 3));
    return Array.from({ length: steps }, (_, k) => ({ x: a.x + ((b.x - a.x) * k) / steps, y: a.y + ((b.y - a.y) * k) / steps }));
  });
  const n = path.length;
  const from = Math.floor(n * start);
  let out = Array.from({ length: n + extra }, (_, i) => path[(from + i) % n]);
  for (let pass = 0; pass < round; pass++) {
    out = out.map((p, i) => (i > 0 && i < out.length - 1 ? { x: (out[i - 1].x + p.x + out[i + 1].x) / 3, y: (out[i - 1].y + p.y + out[i + 1].y) / 3 } : p));
  }
  const phase = rand() * 6;
  return out.map((p, i) => ({ x: p.x + 1.5 * Math.sin(i / 9 + phase) + rand() - 0.5, y: p.y + 1.5 * Math.cos(i / 11 + phase) + rand() - 0.5 }));
}

const farthestCorner = (want: Px[], got: Px[]) => Math.max(...want.map((w) => Math.min(...got.map((g) => Math.hypot(g.x - w.x, g.y - w.y)))));

const shapes: Record<string, Px[]> = {
  rectangle: px([[0, 0], [220, 0], [220, 140], [0, 140]]),
  L: px([[0, 0], [220, 0], [220, 90], [100, 90], [100, 220], [0, 220]]),
  'angled wall': px([[0, 0], [220, 0], [160, 150], [0, 150]]),
  'cut corner': px([[0, 0], [150, 0], [220, 70], [220, 160], [0, 160]]),
  triangle: px([[0, 0], [240, 0], [120, 190]]),
};

describe('a rough loop becomes the shape that was meant', () => {
  for (const [name, corners] of Object.entries(shapes)) {
    it(`${name}: right number of corners, each within 12 px, wherever the pen starts`, () => {
      for (let seed = 1; seed <= 12; seed++) {
        const got = outlineFromStroke(drawn(corners, { seed, start: seed / 13, extra: (seed % 5) * 3 - 6 }));
        expect(got?.points, `${name} seed ${seed}`).toHaveLength(corners.length);
        expect(got?.curved).toBe(false);
        expect(farthestCorner(corners, got!.points)).toBeLessThan(12);
      }
    });
  }

  it('keeps a round building round', () => {
    const circle = Array.from({ length: 200 }, (_, i) => ({ x: 100 * Math.cos((i * Math.PI) / 100), y: 100 * Math.sin((i * Math.PI) / 100) }));
    const got = outlineFromStroke(circle)!;
    expect(got.curved).toBe(true);
    expect(got.points.length).toBeGreaterThanOrEqual(10);
    expect(got.points.length).toBeLessThanOrEqual(24);
    for (const p of got.points) expect(Math.abs(Math.hypot(p.x, p.y) - 100)).toBeLessThan(3);
  });

  it('cuts off tails where the ends of the loop cross', () => {
    const stroke = px([[-20, 0], [220, 0], [220, 140], [0, 140], [0, -25]]);
    const got = outlineFromStroke(stroke)!;
    expect(got.points).toHaveLength(4);
    expect(farthestCorner(shapes.rectangle, got.points)).toBeLessThan(4);
  });

  it('rejects taps, dots and straight lines', () => {
    expect(outlineFromStroke(px([[0, 0]]))).toBeNull();
    expect(outlineFromStroke(px([[0, 0], [3, 2], [1, 4], [0, 0]]))).toBeNull();
    expect(outlineFromStroke(px([[0, 0], [100, 0], [200, 0]]))).toBeNull();
  });
});
