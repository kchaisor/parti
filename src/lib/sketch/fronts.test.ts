import { describe, expect, it } from 'vitest';
import type { Position } from '../geo';
import { planApartments, type FloorPlan } from './apartments';
import { blocksOf } from './blocks';
import type { Layout } from './layout';
import { localProjector, type Metres } from './projection';
import { ORIGIN, ringAt } from './testGeo';
import { rotate } from './testShapes';

const { project } = localProjector(ORIGIN);
const rect = (w: number, d: number): Metres[] => [[0, 0], [w, 0], [w, d], [0, d]];
const ell: Metres[] = [[0, 0], [45, 0], [45, 14], [14, 14], [14, 40], [0, 40]];

function floorOf(pts: Metres[], layout?: Layout): FloorPlan {
  const ring = ringAt(pts);
  const plan = planApartments(ring, blocksOf(ring, { storeys: 4 }), 3, layout);
  if (plan.kind !== 'ok') throw new Error(plan.reason);
  return plan.floors[plan.floors.length - 1];
}
const long = ([a, b]: [Position, Position]) => {
  const [p, q] = [project(a), project(b)];
  return Math.hypot(q[0] - p[0], q[1] - p[1]);
};
/** How far a point is from the nearest wall of an outline. */
const offWall = (p: Metres, ring: Metres[]) => Math.min(...ring.map((a, i) => {
  const b = ring[(i + 1) % ring.length];
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}));

describe('widths of homes', () => {
  it.each<[string, Metres[], Layout | undefined]>([
    ['a bar', rect(40, 18), undefined],
    ['an L', ell, undefined],
    ['a turned L', rotate(ell, 33), undefined],
    ['walls a little off square', [[0, 0], [42, 2], [40, 19], [-2, 17]], undefined],
    ['homes around stairs', rect(60, 14), { access: 'stairs' }],
    ['an L around stairs', ell, { access: 'stairs' }],
  ])('measures every home in %s along an outside wall', (_, pts, layout) => {
    const outline = ringAt(pts).map(project);
    const { homes } = floorOf(pts, layout);
    expect(homes.length).toBeGreaterThan(2);
    for (const h of homes) {
      expect(h.front).not.toBeNull();
      const { wall, widthM } = h.front!;
      expect(widthM).toBeCloseTo(long(wall), 2);
      expect(widthM).toBeLessThanOrEqual(h.windowWallM + 0.3);
      for (const p of wall) for (const ring of [outline, h.ring.map(project)]) expect(offWall(project(p), ring)).toBeLessThan(0.06);
    }
  });

  it('adds up to the length of a wall that only has homes on it', () => {
    const { homes } = floorOf(rect(30, 18));
    const sides = [0, 18].map((y) => homes.filter((h) => h.front!.wall.every((p) => Math.abs(project(p)[1] - y) < 0.1)).reduce((sum, h) => sum + h.front!.widthM, 0));
    expect(Math.max(...sides)).toBeCloseTo(30, 1);
  });

  it('reads the width along the wing, not down a longer end wall', () => {
    const { homes } = floorOf(rect(60, 14), { access: 'stairs' });
    for (const h of homes) expect(Math.abs(project(h.front!.wall[0])[1] - project(h.front!.wall[1])[1])).toBeLessThan(0.05);
  });
});
